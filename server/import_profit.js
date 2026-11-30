import {  getFirestore, collection, getDocs, addDoc, deleteDoc, doc  } from 'firebase/firestore';
import fs from 'fs';
import path from 'path';
import firebaseClient from './firebaseClient.cjs';
const { db } = firebaseClient;

async function run() {
  try {
    console.log('Wiping existing profit_ledger...');
    const oldSnap = await getDocs(collection(db, 'profit_ledger'));
    let deletedCount = 0;
    for (const d of oldSnap.docs) {
      await deleteDoc(doc(db, 'profit_ledger', d.id));
      deletedCount++;
    }
    console.log(`Deleted ${deletedCount} old records.`);

    console.log('Fetching users to map agent IDs...');
    const usersSnap = await getDocs(collection(db, 'users'));
    const users = [];
    usersSnap.forEach(doc => {
      users.push({ uid: doc.id, name: doc.data().name || doc.data().email });
    });
    
    console.log(`Found ${users.length} users. Parsing JSON...`);
    const dataPath = path.join(import.meta.dirname, '../src/historical_profit.json');
    const entries = JSON.parse(fs.readFileSync(dataPath, 'utf-8'));
    
    console.log(`Parsed ${entries.length} valid entries. Starting upload...`);
    
    let successCount = 0;
    
    for (const entry of entries) {
      const match = users.find(u => u.name && u.name.toLowerCase().includes(entry.agentName.toLowerCase()));
      
      const dataToSave = {
        ...entry,
        agentId: match ? match.uid : entry.agentName,
        agentName: match ? match.name : entry.agentName,
        createdAt: new Date().toISOString(),
        createdBy: 'system_migration'
      };
      
      await addDoc(collection(db, 'profit_ledger'), dataToSave);
      successCount++;
    }
    
    console.log(`Successfully imported ${successCount} records.`);
    process.exit(0);
    
  } catch (err) {
    console.error('Error during import:', err);
    process.exit(1);
  }
}

run();
