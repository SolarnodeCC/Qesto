/**
 * Requirement: ADR-040 (KB vector pipeline) — kb:sync CLI argument contract.
 */
import { describe, expect, it } from 'vitest'
import { DEFAULT_KB_SYNC_ENDPOINT, kbSyncHeaders, parseKbSyncCliArgs } from '../../scripts/kb-sync-cli'

describe('kb-sync CLI argument parsing', () => {
  it('defaults to sync when CI passes only --delete', () => {
    expect(parseKbSyncCliArgs(['--delete'])).toEqual({
      cmd: 'sync',
      hasDeleteFlag: true,
    })
  })

  it('uses the first non-flag argument as the command even when flags come first', () => {
    expect(parseKbSyncCliArgs(['--delete', 'status'])).toEqual({
      cmd: 'status',
      hasDeleteFlag: true,
    })
  })

  it('still exposes unknown non-flag commands for the usage error path', () => {
    expect(parseKbSyncCliArgs(['--delete', 'unknown'])).toEqual({
      cmd: 'unknown',
      hasDeleteFlag: true,
    })
  })

  it('supports the short delete flag with explicit commands', () => {
    expect(parseKbSyncCliArgs(['reset', '-d'])).toEqual({
      cmd: 'reset',
      hasDeleteFlag: true,
    })
  })
})

describe('kb-sync upload target + auth headers', () => {
  // workers.dev is disabled (wrangler.toml workers_dev = false); the old default
  // URL stopped resolving and every KB upload failed silently.
  it('defaults to the production API origin, not workers.dev', () => {
    expect(DEFAULT_KB_SYNC_ENDPOINT).toBe('https://qesto.cc/api/admin/kb-sync')
    expect(DEFAULT_KB_SYNC_ENDPOINT).not.toContain('workers.dev')
  })

  it('authenticates with x-admin-key alone when no Access token is configured', () => {
    expect(kbSyncHeaders('k'.repeat(32))).toEqual({ 'x-admin-key': 'k'.repeat(32), 'Content-Type': 'application/json' })
  })

  it('adds Cloudflare Access headers only when both are set', () => {
    const h = kbSyncHeaders('key', 'id', 'secret')
    expect(h['cf-access-client-id']).toBe('id')
    expect(h['cf-access-client-secret']).toBe('secret')
    expect(kbSyncHeaders('key', 'id', '')['cf-access-client-id']).toBeUndefined()
  })
})
