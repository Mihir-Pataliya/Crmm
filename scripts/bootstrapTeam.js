const admin = require('firebase-admin');
const path = require('path');
const { projectId } = require('../server/firebaseEnvironment.cjs');

// NOTE: You must provide a serviceAccountKey.json in the scripts folder
// or set GOOGLE_APPLICATION_CREDENTIALS for this to work.
try {
  const serviceAccount = require('./serviceAccountKey.json');
  admin.initializeApp({
    credential: admin.credential.cert(serviceAccount),
    projectId
  });
} catch (e) {
  console.error("Missing serviceAccountKey.json in scripts folder.");
  console.error("Falling back to default application credentials.");
  admin.initializeApp({ projectId });
}

const db = admin.firestore();
const auth = admin.auth();
const bootstrapTempPassword = process.env.BOOTSTRAP_TEMP_PASSWORD;

if (!bootstrapTempPassword || bootstrapTempPassword.length < 12) {
  console.error("Set BOOTSTRAP_TEMP_PASSWORD to a unique temporary password with at least 12 characters before bootstrapping users.");
  process.exit(1);
}

const TEAM_CONFIG = {
  'admin@humefreight.com.au': {
    role: 'admin',
    assignedNumber: '+61361635013',
    phoneExtension: '29610',
    name: 'Admin'
  },
  'operations@humefreight.com.au': {
    role: 'support_agent',
    assignedNumber: '+61468008008',
    phoneExtension: '29613',
    name: 'Operations'
  },
  'bookings@humefreight.com.au': {
    role: 'team_lead',
    assignedNumber: '+61468008308',
    phoneExtension: '29612',
    name: 'Bookings'
  },
  'sales@humefreight.com.au': {
    role: 'sales_rep',
    assignedNumber: '+61482086541',
    phoneExtension: '29611',
    name: 'Sales'
  }
};

async function bootstrapTeam() {
  console.log("Starting team bootstrap...");
  
  for (const [email, config] of Object.entries(TEAM_CONFIG)) {
    try {
      let userRecord;
      try {
        userRecord = await auth.getUserByEmail(email);
        console.log(`User ${email} already exists in Auth. Updating...`);
      } catch (err) {
        if (err.code === 'auth/user-not-found') {
          console.log(`User ${email} not found in Auth. Creating...`);
          userRecord = await auth.createUser({
            email,
            password: bootstrapTempPassword,
            displayName: config.name,
            emailVerified: true
          });
        } else {
          throw err;
        }
      }

      // Update Firestore
      const userRef = db.collection('users').doc(userRecord.uid);
      await userRef.set({
        uid: userRecord.uid,
        email: email,
        name: config.name,
        role: config.role,
        assignedNumber: config.assignedNumber,
        phoneExtension: config.phoneExtension,
        status: 'active',
        createdAt: admin.firestore.FieldValue.serverTimestamp()
      }, { merge: true });

      console.log(`✅ Bootstrapped: ${email} -> ${config.role} / ${config.assignedNumber}`);
    } catch (error) {
      console.error(`❌ Error bootstrapping ${email}:`, error);
    }
  }
  
  console.log("Bootstrap complete.");
  process.exit(0);
}

bootstrapTeam();
