const { getFirestore, collection, getDocs } = require('firebase/firestore');
const { db } = require('../server/firebaseClient.cjs');

async function run() {
  try {
    console.log('Fetching users from Firestore...');
    const snap = await getDocs(collection(db, 'users'));
    console.log(`Found ${snap.size} users:`);
    snap.forEach(doc => {
      console.log(`UID: ${doc.id}`);
      console.log(`  Email: ${doc.data().email}`);
      console.log(`  Name: ${doc.data().name}`);
      console.log(`  Assigned Number: ${doc.data().assignedNumber}`);
      console.log(`  Role: ${doc.data().role}`);
    });
  } catch (err) {
    console.error('Error:', err);
  }
}

run();
