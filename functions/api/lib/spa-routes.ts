/**
 * SPA route allowlist for Cloudflare Pages catch-all (`functions/[[path]].ts`).
 * First-segment matching: `/templates/xyz` is valid when `/templates` is listed.
 * Keep in sync with `src/App.tsx` `<Route path=…>` prefixes — the unit test
 * `tests/unit/spa-routes.test.ts` enforces that contract.
 */

/** Published competitor comparison slugs (must match src/pages/vs/compareData.ts). */
export const VS_COMPETITOR_SLUGS = new Set(['mentimeter', 'slido', 'parabol'])

/** Valid SPA route prefixes that should return HTTP 200 at the edge. */
export const validSpaRoutes = [
  '/',
  '/login',
  '/reset-password',
  '/privacy',
  '/terms',
  '/pricing',
  '/events',
  '/hr',
  '/nonprofit',
  '/nonprofits',
  '/consulting',
  '/features',
  '/use-cases',
  '/trust',
  '/templates',
  '/dashboard',
  '/settings',
  '/admin',
  '/sessions',
  '/join',
  '/j',
  '/display',
  '/th',
  '/teams', // nested /teams/:id… only; bare /teams redirects in [[path]].ts
  '/marketplace',
  '/partner',
  '/developers',
  '/compare',
  // Added for #1079 — were in App.tsx but missing from the edge allowlist
  '/legal',
  '/marketing',
  '/r',
  '/i',
  '/d',
  '/e',
  '/studio',
  '/embed',
  '/connect',
  '/learn',
]

export function isValidSpaRoute(pathname: string): boolean {
  const parts = pathname.split('/').filter(Boolean)
  if (parts.length === 0) return true // root

  if (parts[0] === 'vs') {
    return parts.length === 2 && VS_COMPETITOR_SLUGS.has(parts[1])
  }

  const firstSegment = '/' + parts[0]
  return validSpaRoutes.some((route) => {
    if (route === firstSegment) return true
    if (route.endsWith('/*') && firstSegment === route.slice(0, -2)) return true
    return route === pathname
  })
}
