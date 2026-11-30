const forceEmulators = process.env.CRM_FIREBASE_MODE === 'emulator' ||
  process.env.npm_lifecycle_event === 'dev:all';
const isProduction = !forceEmulators &&
  (process.env.CRM_FIREBASE_MODE === 'production' || process.env.NODE_ENV === 'production');
const projectId = isProduction ? 'growthcrm-xyz2026' : 'demo-growthcrm-local';
const firestoreEmulatorHost = '127.0.0.1:8080';
const authEmulatorHost = '127.0.0.1:9099';
const storageEmulatorHost = '127.0.0.1:9199';

if (!isProduction) {
  process.env.FIRESTORE_EMULATOR_HOST = firestoreEmulatorHost;
  process.env.FIREBASE_AUTH_EMULATOR_HOST = authEmulatorHost;
  process.env.STORAGE_EMULATOR_HOST = `http://${storageEmulatorHost}`;
  process.env.FIREBASE_STORAGE_EMULATOR_HOST = storageEmulatorHost;
  process.env.GCLOUD_PROJECT = projectId;
} else {
  delete process.env.FIRESTORE_EMULATOR_HOST;
  delete process.env.FIREBASE_AUTH_EMULATOR_HOST;
  delete process.env.STORAGE_EMULATOR_HOST;
  delete process.env.FIREBASE_STORAGE_EMULATOR_HOST;
}

module.exports = Object.freeze({
  isProduction,
  projectId,
  firestoreEmulatorHost,
  authEmulatorHost,
  storageEmulatorHost,
  firestoreApiRoot: isProduction
    ? 'https://firestore.googleapis.com/v1'
    : `http://${firestoreEmulatorHost}/v1`,
  firestoreDocumentsUrl: isProduction
    ? `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents`
    : `http://${firestoreEmulatorHost}/v1/projects/${projectId}/databases/(default)/documents`,
  authApiBaseUrl: isProduction
    ? 'https://identitytoolkit.googleapis.com'
    : `http://${authEmulatorHost}/identitytoolkit.googleapis.com`
});
