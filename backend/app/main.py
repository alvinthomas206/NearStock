import os
from contextlib import asynccontextmanager
from typing import Annotated

import firebase_admin
from fastapi import Depends, FastAPI, HTTPException
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from firebase_admin import auth
from sqlalchemy import create_engine, text


@asynccontextmanager
async def lifespan(application: FastAPI):
    project = os.environ["FIREBASE_PROJECT_ID"]
    try:
        identity_app = firebase_admin.get_app("nearstock-business-api")
    except ValueError:
        identity_app = firebase_admin.initialize_app(
            options={"projectId": project}, name="nearstock-business-api"
        )
    engine = create_engine(os.environ["DATABASE_URL"], pool_pre_ping=True)
    application.state.identity_app = identity_app
    application.state.engine = engine
    try:
        yield
    finally:
        engine.dispose()


app = FastAPI(title="NearStock Business API", lifespan=lifespan)
bearer = HTTPBearer(auto_error=False)


def identity(credentials: Annotated[HTTPAuthorizationCredentials | None, Depends(bearer)]):
    if credentials is None:
        raise HTTPException(401, "Authentication required", headers={"WWW-Authenticate": "Bearer"})
    try:
        return auth.verify_id_token(
            credentials.credentials, app=app.state.identity_app, check_revoked=True
        )
    except (auth.InvalidIdTokenError, auth.ExpiredIdTokenError,
            auth.RevokedIdTokenError, auth.UserDisabledError):
        raise HTTPException(401, "Invalid or expired credentials",
                            headers={"WWW-Authenticate": "Bearer"}) from None
    except Exception:
        raise HTTPException(503, "Identity service unavailable") from None


@app.get("/health/ready")
def ready():
    try:
        with app.state.engine.connect() as connection:
            connection.execute(text("SELECT 1 FROM businesses LIMIT 1"))
    except Exception:
        raise HTTPException(503, "Business database unavailable") from None
    return {"ready": True}


@app.get("/v1/me/branches")
def my_branches(actor: Annotated[dict, Depends(identity)]):
    statement = text("""
        SELECT b.business_id, b.id, b.name, m.role
        FROM branch_memberships AS m
        JOIN branches AS b ON (m.business_id, m.branch_id) = (b.business_id, b.id)
        JOIN businesses AS tenant ON tenant.id = b.business_id
        WHERE m.firebase_uid = :uid AND tenant.active AND b.active
        ORDER BY b.business_id, b.id
    """)
    with app.state.engine.connect() as connection:
        return [dict(row) for row in connection.execute(statement, {"uid": actor["uid"]}).mappings()]
