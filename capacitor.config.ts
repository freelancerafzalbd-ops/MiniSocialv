/**
 * Capacitor native Android/iOS wrapper configuration for MiniSocial.
 * Uses the exact same dark React + Tailwind + PWA build from `dist/`.
 *
 * To build Android APK / iOS app locally (requires Android Studio / Xcode):
 *   npm install @capacitor/core @capacitor/cli @capacitor/android @capacitor/ios
 *   npm run build
 *   npx cap add android
 *   npx cap sync android
 *   npx cap open android
 */
const config = {
  appId: 'com.minisocial.app',
  appName: 'MiniSocial',
  webDir: 'dist',
  bundledWebRuntime: false,
  backgroundColor: '#101114',
  server: {
    androidScheme: 'https',
    // For production pointing to your hosted Laravel API domain, keep webDir bundled
    // and set VITE_API_URL=https://yourdomain.com/api before running `npm run build`.
  },
  android: {
    backgroundColor: '#101114',
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  ios: {
    backgroundColor: '#101114',
    contentInset: 'always',
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 1500,
      backgroundColor: '#101114',
      showSpinner: false,
      splashFullScreen: true,
      splashImmersive: true,
    },
    StatusBar: {
      style: 'DARK',
      backgroundColor: '#101114',
    },
  },
};

export default config;
