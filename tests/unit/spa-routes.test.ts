import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { describe, expect, it } from 'vitest'
import { isValidSpaRoute, validSpaRoutes } from '../../functions/api/lib/spa-routes'

/**
 * #1079 — keep `validSpaRoutes` in sync with every `<Route path>` in App.tsx.
 * Parses route path strings and asserts the edge allowlist accepts each prefix.
 */

const APP_TSX = resolve(__dirname, '../../src/App.tsx')

function extractAppRoutePaths(source: string): string[] {
  const paths: string[] = []
  const re = /<Route\s+path=\{?"([^"}]+)"\}?/g
  let match: RegExpExecArray | null
  while ((match = re.exec(source)) !== null) {
    paths.push(match[1])
  }
  return paths
}

function samplePath(routePath: string): string {
  if (routePath === '*') return '/definitely-not-a-route-xyz'
  // /vs/:slug only accepts published competitor slugs (see VS_COMPETITOR_SLUGS).
  if (routePath === '/vs/:slug') return '/vs/mentimeter'
  return routePath
    .split('/')
    .map((seg) => {
      if (!seg) return ''
      if (seg.startsWith(':')) return 'x'
      return seg
    })
    .join('/')
}

describe('validSpaRoutes ↔ App.tsx (#1079)', () => {
  const appSource = readFileSync(APP_TSX, 'utf8')
  const routePaths = extractAppRoutePaths(appSource)

  it('finds Route paths in App.tsx', () => {
    expect(routePaths.length).toBeGreaterThan(40)
    expect(routePaths).toContain('/legal')
    expect(routePaths).toContain('/r/:code')
    expect(routePaths).toContain('/studio')
    expect(routePaths).toContain('/embed/playground')
    expect(routePaths).toContain('/connect/join')
    expect(routePaths).toContain('/learn/instructor')
    expect(routePaths).toContain('/marketing')
  })

  it('accepts every App.tsx route prefix via isValidSpaRoute', () => {
    const failures: string[] = []
    for (const routePath of routePaths) {
      if (routePath === '*') continue
      const sample = samplePath(routePath)
      if (!isValidSpaRoute(sample)) {
        failures.push(`${routePath} (sample ${sample})`)
      }
    }
    expect(failures, `missing from validSpaRoutes: ${failures.join(', ')}`).toEqual([])
  })

  it('includes the prefixes called out in #1079', () => {
    for (const prefix of ['/legal', '/marketing', '/r', '/i', '/d', '/e', '/studio', '/embed', '/connect', '/learn']) {
      expect(validSpaRoutes).toContain(prefix)
      expect(isValidSpaRoute(prefix)).toBe(true)
    }
  })

  it('still rejects unknown first segments', () => {
    expect(isValidSpaRoute('/not-a-real-qesto-page')).toBe(false)
  })
})
