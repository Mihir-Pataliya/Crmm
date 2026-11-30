import admin from 'firebase-admin';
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
  const snap = await db.collection('freight_jobs')
    .orderBy('createdAt', 'desc')
    .limit(7)
    .get();

  console.log("Last 7 Jobs:\n");
  snap.docs.forEach(d => {
    const data = d.data();
    console.log(`[JobRef: ${data.jobRef}] - Assigned To: ${data.assignedTo} | Status: ${data.status} | Profit: $${data.profit} | Created: ${data.createdAt ? data.createdAt.toDate().toISOString() : 'N/A'}`);
  });
  
  process.exit(0);
}
run();
