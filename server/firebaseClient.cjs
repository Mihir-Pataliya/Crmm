const { initializeApp } = require('firebase/app');
const {
  getFirestore,
  connectFirestoreEmulator
} = require('firebase/firestore');
const { getAuth, connectAuthEmulator } = require('firebase/auth');
const { getStorage, connectStorageEmulator } = require('firebase/storage');
const firebaseEnvironment = require('./firebaseEnvironment.cjs');

const firebaseConfig = firebaseEnvironment.isProduction
  ? {
      projectId: 'growthcrm-xyz2026',
      appId: '1:603899494981:web:e91549c853e41280b7992c',
      storageBucket: 'growthcrm-xyz2026.firebasestorage.app',
      apiKey: 'AIzaSyCr3hCABsRYCwXlHrgFvR0AjfWRPtoO6K4',
      authDomain: 'growthcrm-xyz2026.firebaseapp.com',
      messagingSenderId: '603899494981'
    }
  : {
      projectId: firebaseEnvironment.projectId,
      appId: '1:123456789:web:local',
      storageBucket: 'demo-growthcrm-local.appspot.com',
      apiKey: 'demo-key',
      authDomain: 'demo-growthcrm-local.firebaseapp.com',
      messagingSenderId: '123456789'
    };

const app = initializeApp(firebaseConfig, 'crm-maintenance');
const db = getFirestore(app);
const auth = getAuth(app);
const storage = getStorage(app);

if (!firebaseEnvironment.isProduction) {
  connectFirestoreEmulator(db, '127.0.0.1', 8080);
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true });
  connectStorageEmulator(storage, '127.0.0.1', 9199);
}

module.exports = { app, db, auth, storage, firebaseEnvironment };
