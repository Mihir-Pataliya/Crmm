import { getFirestore, collection, getDocs } from 'firebase/firestore';
import firebaseClient from '../server/firebaseClient.cjs';
const { db } = firebaseClient;
getDocs(collection(db, 'users')).then(snap => {
  snap.forEach(doc => console.log(doc.id, doc.data()));
}).catch(console.error);
