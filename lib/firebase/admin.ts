import { cert, getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { initializeFirestore } from 'firebase-admin/firestore';
import { getStorage } from 'firebase-admin/storage';

const projectId = process.env.FIREBASE_PROJECT_ID;
const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
const privateKey = process.env.FIREBASE_PRIVATE_KEY;
export const isFirebaseAdminConfigured = Boolean(projectId && clientEmail && privateKey && !clientEmail.includes('demo'));

let app: App | undefined;
if (isFirebaseAdminConfigured) {
  try {
    app = getApps().find((entry) => entry.name === '[DEFAULT]') ?? initializeApp({
      credential: cert({ projectId, clientEmail, privateKey: privateKey?.replace(/\\n/g, '\n') }),
      storageBucket: process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET,
    });
  } catch {
    console.warn('Firebase Admin could not initialize. Check the server credential configuration.');
  }
}

export const adminAuth = app ? getAuth(app) : null;
export const adminDb = app ? initializeFirestore(app, { preferRest: true }) : null;
export const adminStorage = app ? getStorage(app) : null;
