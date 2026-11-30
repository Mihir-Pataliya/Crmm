await import('./env.js');
process.env.NODE_ENV = 'development';
process.env.CRM_FIREBASE_MODE = 'emulator';
await import('./index.js');
