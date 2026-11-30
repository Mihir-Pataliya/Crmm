const admin = require('firebase-admin');
const { projectId } = require('../server/firebaseEnvironment.cjs');
const path = require('path');

// Initialize Firebase Admin
try {
  const serviceAccount = require('./serviceAccountKey.json');
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    projectId
  });
} catch (e) {
  console.log("Missing serviceAccountKey.json in scripts folder, using default credentials");
  admin.initializeApp({ projectId });
}

const db = admin.firestore();
const auth = admin.auth();

const TARGET_EMAILS = [
  'admin@humefreight.com.au',
  'operations@humefreight.com.au',
  'bookings@humefreight.com.au',
  'sales@humefreight.com.au'
];

const EXPECTED_MAPPING = {
  'admin@humefreight.com.au': { assignedNumber: '+61361635013', role: 'admin' },
  'operations@humefreight.com.au': { assignedNumber: '+61468008008', role: 'support_agent' },
  'bookings@humefreight.com.au': { assignedNumber: '+61468008308', role: 'team_lead' },
  'sales@humefreight.com.au': { assignedNumber: '+61482086541', role: 'sales_rep' }
};

async function runHealthCheck() {
  console.log("=== SYSTEM HEALTH CHECK ===");
  const report = [];

  for (const email of TARGET_EMAILS) {
    const status = {
      Email: email,
      Role: 'N/A',
      'Assigned DID': 'N/A',
      'Phone Extension': 'N/A',
      'Auth Status': 'N/A',
      'Config Match': 'N/A',
      Notes: []
    };

    // Check Auth
    let authUid = null;
    try {
      const userRecord = await auth.getUserByEmail(email);
      authUid = userRecord.uid;
      status['Auth Status'] = 'VALID (Auth Record Exists)';
    } catch (err) {
      if (err.code === 'auth/user-not-found') {
        status['Auth Status'] = 'MISSING in Auth';
        status.Notes.push('No Firebase Auth record.');
      } else {
        status['Auth Status'] = `ERROR: ${err.message}`;
      }
    }

    // Check Firestore
    let fsUser = null;
    if (authUid) {
      const docSnap = await db.collection('users').doc(authUid).get();
      if (docSnap.exists) {
        fsUser = docSnap.data();
      } else {
        // Fallback: search by email
        const qSnap = await db.collection('users').where('email', '==', email).get();
        if (!qSnap.empty) {
          fsUser = qSnap.docs[0].data();
        }
      }
    } else {
      const qSnap = await db.collection('users').where('email', '==', email).get();
      if (!qSnap.empty) {
        fsUser = qSnap.docs[0].data();
      }
    }

    if (fsUser) {
      status.Role = fsUser.role || 'MISSING';
      status['Assigned DID'] = fsUser.assignedNumber || 'MISSING';
      status['Phone Extension'] = fsUser.phoneExtension || 'MISSING';

      if (!fsUser.assignedNumber || !fsUser.phoneExtension) {
        status.Notes.push('INCOMPLETE CONFIGURATION');
      }

      // Logic Validation
      const expected = EXPECTED_MAPPING[email];
      if (fsUser.assignedNumber !== expected.assignedNumber) {
        status['Config Match'] = 'MISMATCH';
        status.Notes.push(`DID should be ${expected.assignedNumber}`);
      } else if (fsUser.role !== expected.role) {
        status['Config Match'] = 'MISMATCH';
        status.Notes.push(`Role should be ${expected.role}`);
      } else {
        status['Config Match'] = 'VALID';
      }
    } else {
      status.Notes.push('ACCOUNT MISSING in Firestore');
    }

    report.push(status);
  }

  console.table(report);
  process.exit(0);
}

runHealthCheck();
