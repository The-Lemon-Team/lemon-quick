import type { CapacitorConfig } from '@capacitor/cli';

const target = (process.env.LEMON_QUICK_CAP_TARGET || 'angular').toLowerCase();
const isBadgeTarget = target === 'badge';

const config: CapacitorConfig = {
  appId: 'stack.lemon.quick',
  appName: 'Lemon Quick',
  webDir: isBadgeTarget ? 'dist/quick-badge-mobile' : 'dist/timelines-chat/browser',
  server: {
    androidScheme: 'http',
    cleartext: true,
  },
  android: {
    allowMixedContent: true,
    backgroundColor: isBadgeTarget ? '#faf8ff' : '#1b1d23',
  },
  plugins: {
    StatusBar: {
      overlaysWebView: false,
      style: isBadgeTarget ? 'LIGHT' : 'DARK',
      backgroundColor: isBadgeTarget ? '#faf8ff' : '#1b1d23',
    },
    Keyboard: {
      resize: 'body',
      resizeOnFullScreen: true,
    },
  },
};

export default config;
