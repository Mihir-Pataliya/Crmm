import {  getFirestore, collection, getDocs  } from 'firebase/firestore';
import firebaseClient from './firebaseClient.cjs';
const { db } = firebaseClient;

async function run() {
  try {
    console.log('Fetching users from Firestore...');
    const snap = await getDocs(collection(db, 'users'));
    console.log(`Found ${snap.size} users:`);
    snap.forEach(doc => {
      console.log(`UID: ${doc.id} | Email: ${doc.data().email} | Name: ${doc.data().name} | Assigned Number: ${doc.data().assignedNumber} | Role: ${doc.data().role}`);
    });
  } catch (err) {
    console.error('Error:', err);
  }
}

run();
