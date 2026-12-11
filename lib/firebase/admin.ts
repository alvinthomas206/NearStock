import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { initializeFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

function setting(value: string | undefined) {
  return value?.trim().replace(/^(["'])([\s\S]*)\1$/, '$2').trim();
}

const projectId = setting(process.env.FIREBASE_PROJECT_ID);
const clientEmail = setting(process.env.FIREBASE_CLIENT_EMAIL);
const privateKey = setting(process.env.FIREBASE_PRIVATE_KEY)?.replace(/\\+(?:r\\+)?n/g, '\n');
const missingSettings = [
  !projectId && 'FIREBASE_PROJECT_ID',
  !clientEmail && 'FIREBASE_CLIENT_EMAIL',
  !privateKey && 'FIREBASE_PRIVATE_KEY',
].filter(Boolean);
export const isFirebaseAdminConfigured = missingSettings.length === 0;

let app: App | undefined;
if (isFirebaseAdminConfigured) {
  try {
    app = getApps().find((entry) => entry.name === '[DEFAULT]') ?? initializeApp({
      credential: cert({ projectId, clientEmail, privateKey }),
      storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
    });
  } catch (error) {
    const code = error && typeof error === 'object' && 'code' in error ? error.code : 'unknown';
    console.warn('Firebase Admin configuration rejected:', code);
  }
} else if (process.env.VERCEL === '1') {
  console.warn('Firebase Admin settings missing:', missingSettings.join(', '));
}

export const adminAuth = app ? getAuth(app) : null;
export const adminDb = app ? initializeFirestore(app, { preferRest: true }) : null;
export const adminStorage = app ? getStorage(app) : null;
