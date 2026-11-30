import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.uwegrow.crm',
  appName: 'UweGrow CRM',
  webDir: 'dist',
  server: {
    // Load the LIVE deployed web app instead of the copy bundled at build
    // time. Without this, installed apps run their bundled snapshot forever
    // and never see new CRM releases ("mobile app not updating"). With it,
    // every production deploy reaches installed apps on next launch.
    // Requires one `npx cap sync` + native rebuild to take effect.
    url: 'https://www.uwegrow.com.au',
    androidScheme: 'https',
    cleartext: true,
    allowNavigation: [
      'uwegrow.com.au',
      'www.uwegrow.com.au',
      '*.uwegrow.com.au',
      'project-crm-plum.vercel.app',
      'identitytoolkit.googleapis.com',
      'securetoken.googleapis.com',
      '*.firebaseio.com',
      '*.googleapis.com'
    ]
  }
};

export default config;

