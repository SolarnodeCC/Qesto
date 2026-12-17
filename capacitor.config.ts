import type { CapacitorConfig } from '@capacitor/cli'

/**
 * NATIVE-SHELL-01 — Capacitor wraps the Vite `dist/` bundle (ADR-0042 / ADR-0044).
 * Run: npm run cap:sync   (syncs iOS and Android one at a time, see below)
 */

/**
 * Android WebView origin is https://android-shell.qesto.cc.
 *
 * The default (`https://localhost`) cannot be trusted by the API: real browsers
 * produce it for local HTTPS dev servers, and they hold the qesto.cc
 * SameSite=None cookie. Capacitor's WebViewLocalServer intercepts every request
 * to this host and serves the bundle, so the name never hits DNS from the app.
 * It is a name Qesto owns and that must NEVER get a DNS record or be served by
 * anything — then no browser page can carry this origin (ADR-0042 amendment
 * 2026-12-17, "Android origin"). Allowlisted in functions/api/lib/origin.ts
 * (NATIVE_SHELL_ORIGINS). Changing it orphans the shell's localStorage
 * (offline vote queue, prefs).
 */
export const ANDROID_SHELL_HOSTNAME = 'android-shell.qesto.cc'

/** Native CLI commands that write capacitor.config.json into a platform project. */
const CONFIG_WRITING_COMMANDS = new Set(['sync', 'copy', 'update', 'run'])

/** True when this file is loaded by the Capacitor CLI (`cap` / `capacitor` bin), not by vitest, tsc or Vite. */
export function isCapacitorCli(argv: readonly string[]): boolean {
  const script = (argv[1] ?? '').replace(/\\/g, '/')
  return script.includes('/@capacitor/cli/') || /(^|\/)(cap|capacitor)(\.cmd|\.js)?$/.test(script)
}

/**
 * `server.hostname` is a single key read by BOTH platforms (iOS builds
 * `capacitor://<hostname>` from it), and the Capacitor CLI writes the same
 * config to every platform it syncs. So the Android hostname is only applied
 * when the CLI targets Android alone; iOS keeps `capacitor://localhost`.
 *
 * A config-writing command with no platform would give Android `localhost`
 * (rejected by the API, so it fails closed) — refuse it with a clear message.
 */
export function shellServerConfig(argv: readonly string[]): NonNullable<CapacitorConfig['server']> {
  const server: NonNullable<CapacitorConfig['server']> = {
    androidScheme: 'https',
    // iOS WebView origin is capacitor://localhost. WKWebView refuses custom
    // handlers for schemes it already handles (http/https), and Capacitor's
    // InstanceDescriptor.normalize() silently resets such a value to
    // 'capacitor' — so this used to read 'https' while serving 'capacitor'.
    // The API allowlists this origin in functions/api/lib/origin.ts
    // (NATIVE_SHELL_ORIGINS). Changing it orphans the shell's localStorage
    // (offline vote queue, prefs) — see ADR-0042 amendment 2026-12-17.
    iosScheme: 'capacitor',
  }
  if (!isCapacitorCli(argv)) return server
  const args = argv.slice(2)
  const command = args.find((a) => !a.startsWith('-'))
  const targetsAndroid = args.includes('android')
  const targetsIos = args.includes('ios')
  if (command && CONFIG_WRITING_COMMANDS.has(command) && targetsAndroid === targetsIos) {
    throw new Error(
      `capacitor.config.ts: run "cap ${command}" for one platform at a time ` +
        '(npm run cap:sync / cap:sync:ios / cap:sync:android, or "npx cap ' + command + ' ios" / "npx cap ' + command + ' android"). ' +
        'iOS and Android need different server.hostname values — see ADR-0042 amendment 2026-12-17.',
    )
  }
  if (targetsAndroid && !targetsIos) server.hostname = ANDROID_SHELL_HOSTNAME
  return server
}

const config: CapacitorConfig = {
  appId: 'cc.qesto.app',
  appName: 'Qesto',
  webDir: 'dist',
  server: shellServerConfig(process.argv),
  plugins: {
    PushNotifications: {
      presentationOptions: ['badge', 'sound', 'alert'],
    },
  },
}

export default config
