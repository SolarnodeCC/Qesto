import type { CapacitorConfig } from '@capacitor/cli'

/**
 * NATIVE-SHELL-01 — Capacitor wraps the Vite `dist/` bundle (ADR-0042 / ADR-0044).
 * Run: npm run build && npx cap sync
 *
 * Capacitor 9: the CLI needs Node >=24 (see .nvmrc). Native toolchain minimums and
 * the 7→9 migration notes for local `ios/` / `android/` projects are in ADR-0042.
 */
const config: CapacitorConfig = {
  appId: 'cc.qesto.app',
  appName: 'Qesto',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    iosScheme: 'https',
  },
  plugins: {
    PushNotifications: {
      // Capacitor 9 dropped the deprecated iOS `alert` option; `banner` + `list`
      // together are its replacement (show a banner and keep it in Notification Center).
      presentationOptions: ['badge', 'sound', 'banner', 'list'],
    },
  },
}

export default config
