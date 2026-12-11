import { NextResponse } from 'next/server';
import { adminAuth } from '@/lib/firebase/admin';
import { verifyBearer } from '@/lib/firebase/server-auth';

export async function POST(request: Request) {
  if (!adminAuth) return NextResponse.json({ error: 'Authentication unavailable' }, { status: 503 });
  const identity = await verifyBearer(request);
  if (!identity) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  return NextResponse.json({ uid: identity.uid, admin: identity.admin === true });
}
