import { initializeApp } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import firebaseEnvironment from './firebaseEnvironment.cjs';
const app = initializeApp({ projectId: firebaseEnvironment.projectId });
const db = getFirestore();
db.collection('freight_jobs').where('jobRef', '==', '40538468').get().then(snap => {
  snap.forEach(doc => {
    console.log('Deleting', doc.id);
    doc.ref.delete();
  });
});
