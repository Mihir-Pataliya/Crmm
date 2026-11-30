import {  getFirestore, collection, getDocs  } from 'firebase/firestore';
import firebaseClient from './firebaseClient.cjs';
const { db } = firebaseClient;

async function run() {
  const snap = await getDocs(collection(db, 'profit_ledger'));
  const counts = {};
  snap.forEach(doc => {
    const data = doc.data();
    counts[data.agentName] = (counts[data.agentName] || 0) + 1;
  });
  console.log('Current ledger counts:', counts);
  process.exit(0);
}
run();
