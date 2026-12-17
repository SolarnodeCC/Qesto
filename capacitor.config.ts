import type { CapacitorConfig } from '@capacitor/cli'

/**
 * NATIVE-SHELL-01 — Capacitor wraps the Vite `dist/` bundle (ADR-0042 / ADR-0044).
 * Run: npm run build && npx cap sync
 */
const config: CapacitorConfig = {
  appId: 'cc.qesto.app',
  appName: 'Qesto',
  webDir: 'dist',
  server: {
    androidScheme: 'https',
    // iOS WebView origin is capacitor://localhost. WKWebView refuses custom
    // handlers for schemes it already handles (http/https), and Capacitor's
    // InstanceDescriptor.normalize() silently resets such a value to
    // 'capacitor' — so this used to read 'https' while serving 'capacitor'.
    // The API allowlists this origin in functions/api/lib/origin.ts
    // (NATIVE_SHELL_ORIGINS). Changing it orphans the shell's localStorage
    // (offline vote queue, prefs) — see ADR-0042 amendment 2026-12-17.
    iosScheme: 'capacitor',
  },
  plugins: {
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
}

export default config
