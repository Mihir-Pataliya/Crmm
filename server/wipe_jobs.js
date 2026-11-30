import admin from 'firebase-admin';
import serviceAccount from '../firebase-service-account.json';
import firebaseEnvironment from './firebaseEnvironment.cjs';

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    projectId: firebaseEnvironment.projectId
  });
}

const db = admin.firestore();

async function run() {
  console.log('Wiping freight_jobs collection...');
  const snapshot = await db.collection('freight_jobs').get();
  const batch = db.batch();
  snapshot.docs.forEach((doc) => {
    batch.delete(doc.ref);
  });
  await batch.commit();
  console.log(`Deleted ${snapshot.size} jobs.`);
}

run().catch(console.error);
