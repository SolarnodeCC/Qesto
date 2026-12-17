import { describe, expect, it } from 'vitest'
import { ANDROID_SHELL_HOSTNAME, isCapacitorCli, shellServerConfig } from '../../capacitor.config'
import { isNativeShellOrigin } from '../../functions/api/lib/origin'

// ADR-0042 amendment 2026-12-17: the WebView origin each shell serves from
// must stay in the API's NATIVE_SHELL_ORIGINS allowlist.
const argv = (...args: string[]) => ['/usr/bin/node', '/app/node_modules/.bin/cap', ...args]

/** Origin Capacitor builds from the config (Bridge.java / CAPInstanceDescriptor.swift). */
function androidOrigin(server: ReturnType<typeof shellServerConfig>): string {
  return `${server.androidScheme ?? 'https'}://${server.hostname ?? 'localhost'}`
}
function iosOrigin(server: ReturnType<typeof shellServerConfig>): string {
  return `${server.iosScheme ?? 'capacitor'}://${server.hostname ?? 'localhost'}`
}

describe('capacitor.config shell origins', () => {
  it('Android sync serves from the allowlisted android-shell.qesto.cc origin', () => {
    const server = shellServerConfig(argv('sync', 'android'))
    expect(server.hostname).toBe(ANDROID_SHELL_HOSTNAME)
    expect(androidOrigin(server)).toBe('https://android-shell.qesto.cc')
    expect(isNativeShellOrigin(androidOrigin(server))).toBe(true)
  })

  it('iOS sync keeps capacitor://localhost (no hostname leak from Android)', () => {
    const server = shellServerConfig(argv('sync', 'ios'))
    expect(server.hostname).toBeUndefined()
    expect(iosOrigin(server)).toBe('capacitor://localhost')
    expect(isNativeShellOrigin(iosOrigin(server))).toBe(true)
  })

  it('applies the Android hostname to every Android-targeted command', () => {
    for (const cmd of ['copy', 'update', 'run', 'add', 'open']) {
      expect(shellServerConfig(argv(cmd, 'android')).hostname).toBe(ANDROID_SHELL_HOSTNAME)
    }
  })

  it('refuses a config-writing command with no platform or both platforms', () => {
    expect(() => shellServerConfig(argv('sync'))).toThrow(/one platform at a time/)
    expect(() => shellServerConfig(argv('copy'))).toThrow(/one platform at a time/)
    expect(() => shellServerConfig(argv('sync', 'ios', 'android'))).toThrow(/one platform at a time/)
  })

  it('leaves read-only commands and non-CLI loads alone', () => {
    expect(shellServerConfig(argv('doctor')).hostname).toBeUndefined()
    expect(shellServerConfig(argv('ls')).hostname).toBeUndefined()
    expect(shellServerConfig(['node', 'vitest']).hostname).toBeUndefined()
    // `vitest run` / `vite build` must never trip the one-platform guard.
    expect(() => shellServerConfig(['/usr/bin/node', '/app/node_modules/vitest/vitest.mjs', 'run'])).not.toThrow()
  })

  it('recognises the Capacitor CLI bin however it is launched', () => {
    expect(isCapacitorCli(['node', '/app/node_modules/.bin/cap'])).toBe(true)
    expect(isCapacitorCli(['node', '/app/node_modules/@capacitor/cli/bin/capacitor'])).toBe(true)
    expect(isCapacitorCli(['node', 'C:\\app\\node_modules\\.bin\\cap.cmd'])).toBe(true)
    expect(isCapacitorCli(['node', '/app/node_modules/vitest/vitest.mjs'])).toBe(false)
    expect(isCapacitorCli(['node', '/app/node_modules/.bin/vite'])).toBe(false)
  })

  it('never falls back to the untrusted default Android origin https://localhost', () => {
    expect(isNativeShellOrigin('https://localhost')).toBe(false)
  })
})
