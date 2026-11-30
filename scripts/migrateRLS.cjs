const admin = require('firebase-admin');
const { projectId } = require('../server/firebaseEnvironment.cjs');

// Initialize Firebase Admin (Requires GOOGLE_APPLICATION_CREDENTIALS environment variable)
// export GOOGLE_APPLICATION_CREDENTIALS="/path/to/service-account.json"
// node scripts/migrateRLS.cjs
admin.initializeApp({
  projectId
});

const db = admin.firestore();

async function migrateData() {
  console.log('Starting RLS Data Migration...');

  // 1. Fetch all users to build a map of userId -> teamLeadId
  const usersSnapshot = await db.collection('users').get();
  const userTeamLeadMap = {};
  usersSnapshot.forEach(doc => {
    const data = doc.data();
    if (data.teamLeadId) {
      userTeamLeadMap[doc.id] = data.teamLeadId;
    }
  });

  console.log(`Loaded ${Object.keys(userTeamLeadMap).length} users with a teamLeadId`);

  // 2. Collections to migrate
  const collections = [
    'contacts',
    'deals',
    'activities',
    'tasks',
    'meetings',
    'call_logs'
  ];

  let totalUpdated = 0;

  for (const collectionName of collections) {
    console.log(`Migrating collection: ${collectionName}...`);
    const snapshot = await db.collection(collectionName).get();
    
    const batch = db.batch();
    let batchCount = 0;
    
    snapshot.forEach(doc => {
      const data = doc.data();
      // If document has a userId, and that user has a teamLeadId, but the doc doesn't have it yet
      if (data.userId && userTeamLeadMap[data.userId] && data.teamLeadId !== userTeamLeadMap[data.userId]) {
        batch.update(doc.ref, { teamLeadId: userTeamLeadMap[data.userId] });
        batchCount++;
        totalUpdated++;
      }
    });

    if (batchCount > 0) {
      await batch.commit();
      console.log(`Updated ${batchCount} documents in ${collectionName}`);
    } else {
      console.log(`No documents needed updating in ${collectionName}`);
    }
  }

  console.log(`Migration Complete. Total documents updated: ${totalUpdated}`);
}

migrateData().catch(console.error);
