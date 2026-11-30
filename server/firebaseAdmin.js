import {  initializeApp, cert  } from 'firebase-admin/app';
import {  getAuth  } from 'firebase-admin/auth';
import {  getFirestore  } from 'firebase-admin/firestore';
import firebaseEnvironment from './firebaseEnvironment.cjs';
const admin = {};
import fs from 'fs';
import path from 'path';

let initialized = false;
let hasFirestore = false;
let firestoreUnavailable = false;
const { isProduction, projectId } = firebaseEnvironment;

// Determine if we have explicit credentials (Service Account JSON)
const hasServiceAccountFile = (
  fs.existsSync(path.join(process.cwd(), 'server', 'firebase-service-account.json')) ||
  fs.existsSync(path.join(process.cwd(), 'server', 'service-account.json'))
);
const hasExplicitCredentials = !!process.env.GOOGLE_APPLICATION_CREDENTIALS || !!process.env.FIREBASE_SERVICE_ACCOUNT_JSON || hasServiceAccountFile;

try {
  if (!isProduction) {
    initializeApp({ projectId });
    initialized = true;
    hasFirestore = true;
    console.log(`[Firebase Admin] Local emulator mode. Project: ${projectId}`);
  } else if (hasExplicitCredentials) {
    let serviceAccount;
    if (process.env.FIREBASE_SERVICE_ACCOUNT_JSON) {
      serviceAccount = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT_JSON);
    } else {
      const serviceAccountPath = process.env.GOOGLE_APPLICATION_CREDENTIALS ||
        (fs.existsSync(path.join(process.cwd(), 'server', 'firebase-service-account.json'))
          ? path.join(process.cwd(), 'server', 'firebase-service-account.json')
          : path.join(process.cwd(), 'server', 'service-account.json'));
      serviceAccount = JSON.parse(fs.readFileSync(serviceAccountPath, 'utf8'));
    }
    if (serviceAccount.project_id && serviceAccount.project_id !== projectId) {
      throw new Error(`Firebase service account project must be ${projectId}.`);
    }
    initializeApp({
      credential: cert(serviceAccount),
      projectId
    });
    initialized = true;
    hasFirestore = true;
    console.log(`[Firebase Admin] Initialized with Service Account. Project: ${projectId}`);
  } else {
    // Production without service account credentials uses the REST API fallback.
    markFirestoreUnavailable();
    console.log(`[Firebase Admin] Production mode without Service Account JSON. Project: ${projectId} (using REST API fallback for Firestore).`);
  }
} catch (error) {
  if (error.code === 'app/already-exists') {
    initialized = true;
    hasFirestore = true;
    console.log('[Firebase Admin] App already initialized.');
  } else {
    console.error('[Firebase Admin] Critical: Failed to initialize Firebase Admin SDK:', error.message);
    console.error('[Firebase Admin] Webhook Firestore writes will be DISABLED.');
  }
}

if (initialized) {
  admin.auth = () => getAuth();
  admin.firestore = () => {
    if (firestoreUnavailable) {
      throw new Error('Firebase Admin Firestore unavailable in this local process.');
    }
    return getFirestore();
  };
}

function markFirestoreUnavailable() {
  firestoreUnavailable = true;
  hasFirestore = false;
}

function getHasFirestore() {
  return hasFirestore && !firestoreUnavailable;
}

export { 
  admin,
  initialized,
  hasFirestore,
  getHasFirestore,
  markFirestoreUnavailable
};
