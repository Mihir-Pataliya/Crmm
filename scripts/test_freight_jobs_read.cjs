const { getFirestore, collection, getDocs, query, limit, onSnapshot } = require('firebase/firestore');
const { db } = require('../server/firebaseClient.cjs');

// Note: No auth is provided in this script.
// Let's see if we get a permission error (which we should, since rules require isAuth())

getDocs(query(collection(db, 'freight_jobs'), limit(5)))
  .then(snap => {
    console.log(`Found ${snap.size} freight_jobs`);
    process.exit(0);
  })
  .catch(err => {
    console.error("freight_jobs error:", err.message);
    process.exit(1);
  });
