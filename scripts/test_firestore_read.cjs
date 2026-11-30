const { getFirestore, collection, getDocs, query, limit } = require('firebase/firestore');
const { db } = require('../server/firebaseClient.cjs');

getDocs(query(collection(db, 'call_logs'), limit(5)))
  .then(snap => {
    console.log(`Found ${snap.size} messages`);
    snap.forEach(doc => console.log(doc.id, doc.data()));
  })
  .catch(console.error);
