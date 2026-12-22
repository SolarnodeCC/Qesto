import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'

/**
 * #1080 — Cloudflare Pages merges headers additively unless detached with `!`.
 */
describe('public/_headers detach rules (#1080)', () => {
  const headers = readFileSync(resolve(__dirname, '../../public/_headers'), 'utf8')

  it('detaches X-Frame-Options under /display/*', () => {
    const displayBlock = headers.split('/display/*')[1]?.split('/sw.js')[0] ?? ''
    expect(displayBlock).toMatch(/!\s*X-Frame-Options/)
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
