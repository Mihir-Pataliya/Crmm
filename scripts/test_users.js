import { getFirestore, doc, getDoc } from 'firebase/firestore';
import firebaseClient from '../server/firebaseClient.cjs';
const { db } = firebaseClient;
// we need an auth token to bypass rules, but we can't easily do it.
