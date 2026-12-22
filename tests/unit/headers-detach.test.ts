/**
 * Requirement: issues #1080 / #1088 — Cloudflare Pages merges headers
 * additively unless detached with `!`. `/display/*` must detach both
 * X-Frame-Options and Content-Security-Policy so embed frame-ancestors win.
 */
import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

describe('public/_headers detach rules (#1080 / #1088)', () => {
  const headers = readFileSync(resolve(__dirname, '../../public/_headers'), 'utf8')

  it('detaches X-Frame-Options and Content-Security-Policy under /display/*', () => {
    const displayBlock = headers.split('/display/*')[1]?.split('/sw.js')[0] ?? ''
    // Strip comment lines so prose mentioning frame-ancestors 'none' is ignored.
    const active = displayBlock
      .split('\n')
      .filter((line) => !/^\s*#/.test(line))
      .join('\n')
    expect(active).toMatch(/!\s*X-Frame-Options/)
    expect(active).toMatch(/!\s*Content-Security-Policy/)
    expect(active).toMatch(/Content-Security-Policy:\s/)
    expect(active).toMatch(/frame-ancestors 'self'/)
    expect(active).not.toMatch(/frame-ancestors 'none'/)
  })

  it('does not override CSP on other path blocks without detaching first', () => {
    // No /embed/* or /zoom-embed/* CSP overrides today — if one is added later,
    // it must detach Content-Security-Policy the same way /display/* does.
    for (const section of ['/embed/*', '/zoom-embed/*']) {
      expect(headers.includes(section), section).toBe(false)
    }
  })

  it('detaches Cache-Control under /assets/*, /chunks/*, and /sw.js', () => {
    for (const section of ['/assets/*', '/chunks/*', '/sw.js']) {
      const idx = headers.indexOf(section)
      expect(idx).toBeGreaterThan(-1)
      const block = headers.slice(idx, idx + 180)
      expect(block, section).toMatch(/!\s*Cache-Control/)
      expect(block, section).toMatch(/Cache-Control:/)
    }
  })
})
