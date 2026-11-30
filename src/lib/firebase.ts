import { initializeApp } from 'firebase/app';
import {
  getFirestore, initializeFirestore, persistentLocalCache, persistentMultipleTabManager,
  connectFirestoreEmulator,
  collection, onSnapshot, addDoc as firestoreAddDoc, doc, updateDoc,
  query, orderBy, limit, where, getDocs, deleteDoc,
  setDoc as firestoreSetDoc, getDoc, serverTimestamp, arrayUnion, arrayRemove, Timestamp, writeBatch,
  getCountFromServer, or
} from 'firebase/firestore';
import {
  getAuth, signInWithEmailAndPassword, createUserWithEmailAndPassword,
  connectAuthEmulator,
  signInWithPopup, GoogleAuthProvider, signOut, onAuthStateChanged,
  sendEmailVerification, updateProfile, sendPasswordResetEmail,
  type User
} from 'firebase/auth';
import {
  getStorage, connectStorageEmulator, ref, uploadBytesResumable, getDownloadURL, deleteObject
} from 'firebase/storage';

/**
 * Firebase Configuration
 *
 * Security Note: These API keys are PUBLIC and intentionally exposed in browser code.
 * Firebase uses client-side security rules to protect data.
 *
 * IMPORTANT: Never commit to this file:
 * - Service account JSON files
 * - Private API keys or client secrets
 * - Credentials with admin privileges
 *
 * For backend authentication, use server/firebaseAdmin.js with service account credentials
 * stored in GOOGLE_APPLICATION_CREDENTIALS environment variable.
 */
const isLocalDevelopment = import.meta.env.MODE === 'development';
const firebaseConfig = isLocalDevelopment ? {
  projectId: 'demo-growthcrm-local',
  appId: '1:123456789:web:local',
  storageBucket: 'demo-growthcrm-local.appspot.com',
  apiKey: 'demo-key',
  authDomain: 'demo-growthcrm-local.firebaseapp.com',
  messagingSenderId: '123456789'
} : {
  projectId: "growthcrm-xyz2026",
  appId: "1:603899494981:web:e91549c853e41280b7992c",
  storageBucket: "growthcrm-xyz2026.firebasestorage.app",
  apiKey: "AIzaSyCr3hCABsRYCwXlHrgFvR0AjfWRPtoO6K4",
  authDomain: "growthcrm-xyz2026.firebaseapp.com",
  messagingSenderId: "603899494981"
};

const app = initializeApp(firebaseConfig);

let dbInstance: ReturnType<typeof getFirestore>;
try {
  dbInstance = initializeFirestore(app, {
    localCache: persistentLocalCache({ tabManager: persistentMultipleTabManager() })
  });
} catch {
  dbInstance = getFirestore(app);
}

export const db = dbInstance;

export const auth = getAuth(app);
export const storage = getStorage(app);

if (isLocalDevelopment) {
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectStorageEmulator(storage, '127.0.0.1', 9199);
}

export { ref, uploadBytesResumable, getDownloadURL, deleteObject };
export const googleProvider = new GoogleAuthProvider();

export {
  collection, onSnapshot, doc, updateDoc, query,
  orderBy, limit, where, getDocs, deleteDoc,
  getDoc, serverTimestamp, arrayUnion, arrayRemove, Timestamp, writeBatch,
  getCountFromServer, or,
  signInWithEmailAndPassword, createUserWithEmailAndPassword,
  signInWithPopup, signOut, onAuthStateChanged,
  sendEmailVerification, updateProfile, sendPasswordResetEmail,
  type User
};

export const addDoc = (colRef: any, data: any) => {
  if (data && typeof data === 'object' && typeof window !== 'undefined') {
    // @ts-ignore
    if (window.__TEAM_LEAD_ID__) {
      // @ts-ignore
      data.teamLeadId = window.__TEAM_LEAD_ID__;
    }
  }
  return firestoreAddDoc(colRef, data);
};

export const setDoc = (docRef: any, data: any, options?: any) => {
  if (data && typeof data === 'object' && typeof window !== 'undefined') {
    // @ts-ignore
    if (window.__TEAM_LEAD_ID__) {
      // @ts-ignore
      data.teamLeadId = window.__TEAM_LEAD_ID__;
    }
  }
  if (options) {
    return firestoreSetDoc(docRef, data, options);
  }
  return firestoreSetDoc(docRef, data);
};

