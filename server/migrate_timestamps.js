import admin from 'firebase-admin';
import path from 'path';
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const serviceAccount = require('./service-account.json');
import firebaseEnvironment from './firebaseEnvironment.cjs';

admin.initializeApp({
  credential: admin.credential.cert(serviceAccount),
  projectId: firebaseEnvironment.projectId
});

const db = admin.firestore();

async function run() {
  const snap = await db.collection('freight_jobs').get();
  let count = 0;
  let batch = db.batch();
  let ops = 0;

  for (const doc of snap.docs) {
    const data = doc.data();
    const updates = {};
    
    if (typeof data.createdAt === 'string') {
      updates.createdAt = admin.firestore.Timestamp.fromDate(new Date(data.createdAt));
    }
    if (typeof data.updatedAt === 'string') {
      updates.updatedAt = admin.firestore.Timestamp.fromDate(new Date(data.updatedAt));
    }

    if (Object.keys(updates).length > 0) {
      batch.update(doc.ref, updates);
      ops++;
      count++;
    }

    if (ops === 400) {
      await batch.commit();
      batch = db.batch();
      ops = 0;
    }
  }

  if (ops > 0) {
    await batch.commit();
  }

  console.log(`Migrated ${count} documents to Timestamp.`);
}
run();
