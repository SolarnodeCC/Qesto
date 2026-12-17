/**
 * Requirement: ADR-0042 amendment "Persistent native auth (iOS)".
 *
 * Guards the in-repo Keychain plugin (packages/capacitor-keychain). CI cannot
 * compile Swift, so this pins what would otherwise fail only on a Mac or,
 * worse, silently weaken the token's protection:
 *  - the SPM package, product and podspec names equal the name the Capacitor
 *    CLI derives from the npm name (else `cap sync ios` emits a dependency
 *    Xcode cannot resolve);
 *  - the Swift package floor matches the app's Capacitor major;
 *  - the JS name matches `registerPlugin()`;
 *  - every item is this-device-only and never iCloud-synced.
 */
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'

const root = join(__dirname, '../..')
const pluginDir = join(root, 'packages/capacitor-keychain')
const read = (p: string) => readFileSync(join(pluginDir, p), 'utf8')
const pkg = JSON.parse(read('package.json')) as {
  name: string
  capacitor?: { ios?: { src?: string } }
  peerDependencies?: Record<string, string>
}
const appPkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
  devDependencies: Record<string, string>
}
const packageSwift = read('Package.swift')
const podspec = read('QestoCapacitorKeychain.podspec')
const swiftDir = 'ios/Sources/QestoKeychainPlugin'
const pluginSwift = read(`${swiftDir}/QestoKeychainPlugin.swift`)
const storeSwift = read(`${swiftDir}/KeychainStore.swift`)

/** Copy of fixName() in @capacitor/cli dist/plugin.js. */
function capacitorCliName(npmName: string): string {
  const n = npmName
    .replace(/\//g, '_')
    .replace(/-/g, '_')
    .replace(/@/g, '')
    .replace(/_\w/g, (m) => m[1].toUpperCase())
  return n.charAt(0).toUpperCase() + n.slice(1)
}

const majorOf = (range: string) => Number(range.match(/(\d+)/)?.[1])

describe('packages/capacitor-keychain wiring', () => {
  const cliName = capacitorCliName(pkg.name)

  it('is a Capacitor iOS plugin installed from the repo', () => {
    expect(cliName).toBe('QestoCapacitorKeychain')
    expect(pkg.capacitor?.ios?.src).toBe('ios')
    expect(appPkg.devDependencies[pkg.name]).toBe('file:packages/capacitor-keychain')
  })

  it('SPM package, product and podspec names match the CLI-derived name', () => {
    expect(packageSwift).toMatch(new RegExp(`Package\\(\\s*name: "${cliName}"`))
    expect(packageSwift).toMatch(new RegExp(`\\.library\\(\\s*name: "${cliName}"`))
    expect(podspec).toContain(`s.name = '${cliName}'`)
    expect(packageSwift).toContain(`path: "${swiftDir}"`)
  })

  it('depends on the same Capacitor major as the app', () => {
    const appMajor = majorOf(appPkg.devDependencies['@capacitor/core'])
    expect(appMajor).toBeGreaterThanOrEqual(9)
    expect(packageSwift).toContain(
      `.package(url: "https://github.com/ionic-team/capacitor.git", from: "${appMajor}.0.0")`,
    )
    expect(majorOf(pkg.peerDependencies?.['@capacitor/core'] ?? '')).toBe(appMajor)
    expect(podspec).toContain("s.dependency 'Capacitor'")
  })

  it('JS name matches registerPlugin() in src/lib/native-keychain.ts', () => {
    const ts = readFileSync(join(root, 'src/lib/native-keychain.ts'), 'utf8')
    const jsName = pluginSwift.match(/jsName = "([^"]+)"/)?.[1]
    expect(jsName).toBe('QestoKeychain')
    expect(ts).toContain(`registerPlugin<QestoKeychainPlugin>('${jsName}')`)
    for (const m of ['get', 'set', 'remove']) {
      expect(pluginSwift).toContain(`CAPPluginMethod(name: "${m}", returnType: CAPPluginReturnPromise)`)
      expect(pluginSwift).toContain(`@objc func ${m}(_ call: CAPPluginCall)`)
    }
  })
})

describe('Keychain protection policy', () => {
  it('stores every item this-device-only, never synced', () => {
    expect(storeSwift).toContain('kSecAttrSynchronizable as String: false')
    // Both on create and when overwriting an existing item.
    expect(storeSwift.match(/kSecAttrAccessible as String\]? ?[:=] kSecAttrAccessibleWhenUnlockedThisDeviceOnly/g)).toHaveLength(2)
  })

  it('uses no weaker accessibility class and no third-party Keychain wrapper', () => {
    const swift = storeSwift + pluginSwift
    expect(swift).not.toMatch(/kSecAttrAccessible(Always|AfterFirstUnlock\b|AfterFirstUnlockThisDeviceOnly|WhenUnlocked\b)/)
    expect(swift).not.toMatch(/kSecAttrSynchronizable as String\]? ?[:=] (kCFBooleanTrue|true)|kSecAttrSynchronizableAny/)
    expect(packageSwift + podspec).not.toMatch(/Keychain(Swift|Access)/)
  })

  it('never echoes a stored value in an error', () => {
    const rejects = pluginSwift.match(/call\.reject\([^)]*\)/g) ?? []
    expect(rejects.length).toBeGreaterThan(0)
    for (const r of rejects) expect(r).not.toMatch(/value\b(?! must)/)
  })
})
