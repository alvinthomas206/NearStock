import { adminAuth } from './admin';

export async function verifyBearer(request: Request) {
  const match = /^Bearer (\S+)$/.exec(request.headers.get('authorization') ?? '');
  if (!adminAuth || !match) return null;
  try {
    return await adminAuth.verifyIdToken(match[1], true);
  } catch {
    return null;
  }
}
