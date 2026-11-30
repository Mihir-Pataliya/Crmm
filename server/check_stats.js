import admin from 'firebase-admin';
import path from 'path';
import firebaseEnvironment from './firebaseEnvironment.cjs';

// Initialize Firebase Admin
const serviceAccount = require(path.join(import.meta.dirname, 'firebase-service-account.json'));

if (!admin.apps.length) {
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    projectId: firebaseEnvironment.projectId
  });
}

const db = admin.firestore();

async function check() {
  console.log("--- Checking Profit Ledger ---");
  const profitSnap = await db.collection('profit_ledger').limit(5).get();
  profitSnap.forEach(doc => {
    const data = doc.data();
    console.log(`Profit [${doc.id}]: agentId=${data.agentId}, date=${data.date}, profit=${data.netProfit}`);
  });

  console.log("\n--- Checking Contacts ---");
  const contactsSnap = await db.collection('contacts').limit(5).get();
  contactsSnap.forEach(doc => {
    const data = doc.data();
    console.log(`Contact [${doc.id}]: assignedTo=${data.assignedTo}, name=${data.name}`);
  });

  console.log("\n--- Checking Activities ---");
  const actSnap = await db.collection('activities').where('type', '==', 'call_made').limit(5).get();
  actSnap.forEach(doc => {
    const data = doc.data();
    console.log(`Activity [${doc.id}]: userId=${data.userId}, type=${data.type}`);
  });
  
  process.exit(0);
}

check().catch(console.error);
