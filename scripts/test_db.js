import admin from 'firebase-admin';
import path from 'path';

// Need to pass the service account key
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const serviceAccount = require('./server/firebase-service-account.json');
import firebaseEnvironment from './server/firebaseEnvironment.cjs';

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  projectId: firebaseEnvironment.projectId
});

const db = admin.firestore();

async function run() {
  const snap = await db.collection('freight_jobs').get();
  const noCreatedAt = snap.docs.filter(d => !d.data().createdAt);
  console.log('Total jobs:', snap.docs.length);
  console.log('Jobs without createdAt:', noCreatedAt.length);
  if (noCreatedAt.length > 0) {
    console.log('Sample missing createdAt:', noCreatedAt.map(d => ({id: d.id, jobRef: d.data().jobRef})));
  }
}
run();
