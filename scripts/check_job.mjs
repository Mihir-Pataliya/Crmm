import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { doc, getDoc, deleteDoc } from 'firebase/firestore';
import firebaseClient from '../server/firebaseClient.cjs';
const { auth, db, firebaseEnvironment } = firebaseClient;

async function run() {
  if (firebaseEnvironment.isProduction) {
    throw new Error('This destructive diagnostic is restricted to local Firebase emulators.');
  }
  const { FIREBASE_TEST_EMAIL, FIREBASE_TEST_PASSWORD } = process.env;
  if (!FIREBASE_TEST_EMAIL || !FIREBASE_TEST_PASSWORD) {
    throw new Error('Set FIREBASE_TEST_EMAIL and FIREBASE_TEST_PASSWORD for the local Auth emulator.');
  }
  await signInWithEmailAndPassword(auth, FIREBASE_TEST_EMAIL, FIREBASE_TEST_PASSWORD);
  const snap = await getDoc(doc(db, 'freight_jobs', 'job_40538468'));
  await deleteDoc(doc(db, 'freight_jobs', 'job_40538468'));
  console.log('Deleted 40538468');
  process.exit(0);
}
run().catch(console.error);
