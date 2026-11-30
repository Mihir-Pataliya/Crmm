import { getAuth, signInWithEmailAndPassword } from 'firebase/auth';
import { getFirestore, collection, getDocs } from 'firebase/firestore';
import firebaseClient from '../server/firebaseClient.cjs';
const { auth, db, firebaseEnvironment } = firebaseClient;

async function run() {
  if (firebaseEnvironment.isProduction) {
    throw new Error('This diagnostic is restricted to local Firebase emulators.');
  }
  const { FIREBASE_TEST_EMAIL, FIREBASE_TEST_PASSWORD } = process.env;
  if (!FIREBASE_TEST_EMAIL || !FIREBASE_TEST_PASSWORD) {
    throw new Error('Set FIREBASE_TEST_EMAIL and FIREBASE_TEST_PASSWORD for the local Auth emulator.');
  }
  await signInWithEmailAndPassword(auth, FIREBASE_TEST_EMAIL, FIREBASE_TEST_PASSWORD);
  console.log("Logged in");
  const snap = await getDocs(collection(db, 'users'));
  snap.forEach(doc => console.log(doc.id, doc.data()));
  process.exit(0);
}
run().catch(console.error);
