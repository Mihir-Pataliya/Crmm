import { getFirestore, collection, getDocs, doc, updateDoc, query, where } from 'firebase/firestore';
import dotenv from 'dotenv';
import firebaseClient from './server/firebaseClient.cjs';
dotenv.config({ path: '.env.local' });

const { db } = firebaseClient;

async function run() {
  const usersRef = collection(db, 'users');
  const snapshot = await getDocs(usersRef);
  let updated = 0;
  
  for (const userDoc of snapshot.docs) {
    const data = userDoc.data();
    // Assuming Ankur / admin is operations@humefreight.com.au or the main admin
    if (data.role === 'admin' || data.email === 'operations@humefreight.com.au' || data.email === 'ankur@humefreight.com.au') {
      await updateDoc(doc(db, 'users', userDoc.id), {
        assignedNumber: '+61468008008',
        smsWebhook: 'https://1714.3cx.cloud/sms/twilio/e23fad020b80495aa3eeeeb4001cbee6'
      });
      console.log(`Updated admin user: ${data.email} (${userDoc.id})`);
      updated++;
    }
  }
  
  if (updated === 0) {
    console.log("No admin or operations user found. Creating a generic operations user is not supported yet.");
  }
}

run().then(() => process.exit(0)).catch(e => { console.error(e); process.exit(1); });
