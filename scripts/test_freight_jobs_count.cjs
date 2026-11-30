const admin = require('firebase-admin');
const { projectId } = require('../server/firebaseEnvironment.cjs');

// Since we don't have the service account JSON file, this might not work locally 
// unless the environment has GOOGLE_APPLICATION_CREDENTIALS set.
// Let's try to initialize without credentials to see if it picks up default credentials.
try {
  admin.initializeApp({ projectId });
} catch(e) {
  console.log("Admin init failed", e);
}

const db = admin.firestore();

async function checkJobs() {
  const jobsToFind = ['40557071', '40554698', '40556524', '40556432', '40556435'];
  console.log('Fetching all jobs to count...');
  const snap = await db.collection('freight_jobs').get();
  console.log(`Total jobs in DB: ${snap.size}`);

  const jobs = snap.docs.map(d => ({ id: d.id, ...d.data() }));
  
  for (const jobRef of jobsToFind) {
    const job = jobs.find(j => j.jobRef === jobRef);
    if (job) {
      console.log(`Found ${jobRef}: userId=${job.userId}, assignedTo=${job.assignedTo}, createdAt=${job.createdAt?.toDate ? job.createdAt.toDate().toISOString() : job.createdAt}`);
    } else {
      console.log(`Job ${jobRef} NOT FOUND in collection`);
    }
  }
  process.exit(0);
}

checkJobs().catch(err => {
  console.error(err);
  process.exit(1);
});
