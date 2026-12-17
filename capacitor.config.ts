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
    // Android WebView origin is https://localhost. The API treats it as
    // Bearer-only: CORS without credentials, CSRF rejects any Cookie header,
    // no WS cookie trust (BEARER_ONLY_SHELL_ORIGINS in
    // functions/api/lib/origin.ts), and src/api/client.ts sends
    // credentials: 'omit' on Android. Browsers produce the same origin for
    // local HTTPS dev servers, so it must never become cookie-trusted.
    // Do NOT set server.hostname to change it: Capacitor reads that one key on
    // BOTH platforms, so it would also move the iOS origin off
    // capacitor://localhost — see ADR-0042 amendment 2026-12-17.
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
      // Capacitor 9 dropped the deprecated iOS `alert` option; `banner` + `list`
      // together are its replacement (show a banner and keep it in Notification Center).
      presentationOptions: ['badge', 'sound', 'banner', 'list'],
    },
  },
}

export default config
