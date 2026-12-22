import { Context } from 'hono'
import type { Env } from '../types'
import { listTemplates } from '../lib/templates-kv'
import { listBuiltinGalleryTemplates } from '../lib/builtin-gallery-templates'
import type { ParentApp } from './parent-app'
import { safeLogContext } from '../lib/log'

/** Escape XML-reserved characters so generated URLs/dates can't break well-formedness. */
function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/**
 * Return XML with an explicit content-type. We bypass c.text()/c.html() because
 * those force their own content-type; a sitemap served as text/plain or text/html
 * is rejected by crawlers ("invalid sitemap / unable to fetch urls").
 */
function xmlResponse(xml: string, maxAgeSeconds = 86400): Response {
  return new Response(xml, {
    status: 200,
    headers: {
      'Content-Type': 'application/xml; charset=utf-8',
      'Cache-Control': `public, max-age=${maxAgeSeconds}`,
    },
  })
}

/**
 * SEO-SITEMAP-01: Dynamic sitemap generator for template pages
 * Fetches all templates from MARKETING_KV and generates XML sitemap
 * Cacheable for 24 hours to avoid KV hammering
 */
export async function getDynamicSitemap(c: Context<{ Bindings: Env }>) {
  try {
    const baseUrl = 'https://qesto.cc'
    // Registry query already filters to published, non-discarded templates.
    // Page through the whole public catalog (cached 24h, so the fan-out is
    // amortized); bounded so a pathological catalog can't run away.
    const PAGE = 100
    const MAX_URLS = 5000
    const templates: Awaited<ReturnType<typeof listTemplates>>['templates'] = []

    if (c.env.MARKETING_KV && c.env.DB) {
      for (let offset = 0; offset < MAX_URLS; offset += PAGE) {
        const page = await listTemplates(c.env.DB, c.env.MARKETING_KV, { limit: PAGE, offset })
        templates.push(...page.templates)
        if (page.templates.length < PAGE || templates.length >= page.total) break
      }
    }

    // #1081: empty marketing catalog → emit built-in public templates so the
    // sitemap is never an empty urlset while /templates shows curated seeds.
    const sitemapEntries = templates.length > 0 ? templates : listBuiltinGalleryTemplates()

    // Build sitemap XML
    const urls = sitemapEntries
      .map((t) => {
        const changefreq = t.usageCount > 10 ? 'weekly' : 'monthly'
        const priority = t.usageCount > 20 ? '0.8' : '0.7'
        return `  <url>
    <loc>${escapeXml(`${baseUrl}/templates/${t.id}`)}</loc>
    <lastmod>${escapeXml(String(t.updatedAt))}</lastmod>
    <changefreq>${changefreq}</changefreq>
    <priority>${priority}</priority>
  </url>`
      })
      .join('\n')

    const sitemapXml = `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${urls}
</urlset>`

    // Cache for 24 hours (86400 seconds)
    return xmlResponse(sitemapXml)
  } catch (error) {
    safeLogContext(error, { traceId: c.req.header('cf-ray') ?? 'unknown', route: c.req.path, errorClass: 'SitemapError' })
    return c.json({ error: 'Failed to generate sitemap' }, 500)
  }
}

/**
 * SEO-SITEMAP-02: Sitemap index for multi-part sitemaps
 * References the static marketing sitemap (public/sitemap.xml, served as
 * /sitemap.xml) and the dynamic template sitemap (/sitemap-templates.xml).
 */
export async function getSitemapIndex(_c: Context<{ Bindings: Env }>) {
  const baseUrl = 'https://qesto.cc'
  const now = new Date().toISOString().split('T')[0]

  const sitemapIndexXml = `<?xml version="1.0" encoding="UTF-8"?>
<sitemapindex xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
  <sitemap>
    <loc>${baseUrl}/sitemap.xml</loc>
    <lastmod>${now}</lastmod>
  </sitemap>
  <sitemap>
    <loc>${baseUrl}/sitemap-templates.xml</loc>
    <lastmod>${now}</lastmod>
  </sitemap>
</sitemapindex>`

  return xmlResponse(sitemapIndexXml)
}

/**
 * SEO-INDEXNOW-01: IndexNow key file endpoint
 * Serves at multiple locations for flexibility:
 * - /.well-known/indexnow (Option 2 - recommended)
 * - /indexnow.txt (Option 2 - alternative)
 * - /{key}.txt (Option 1 - if INDEXNOW_KEY_FILE env var matches)
 *
 * Returns plain UTF-8 text file (not JSON/HTML wrapped)
 * Required by IndexNow API specification
 */
export function getIndexNowKey(c: Context<{ Bindings: Env }>) {
  const key = c.env.INDEXNOW_KEY
  if (!key) {
    return c.text('IndexNow key not configured', 404)
  }
  // Serve as plain text file, not wrapped in any markup
  c.header('Content-Type', 'text/plain; charset=utf-8')
  c.header('Cache-Control', 'public, max-age=604800') // 7 days
  return c.text(key, 200)
}

/**
 * SEO-INDEXNOW-02: Dynamic key file endpoint for Option 1
 * Serves key at /{INDEXNOW_KEY_FILE}.txt if configured
 * Allows hosting key file with dynamic filename matching the key itself
 */
export function getIndexNowKeyFile(c: Context<{ Bindings: Env }>) {
  const key = c.env.INDEXNOW_KEY
  const keyFilename = c.env.INDEXNOW_KEY_FILE

  if (!key || !keyFilename) {
    return c.notFound()
  }

  // Return the key as plain UTF-8 text
  c.header('Content-Type', 'text/plain; charset=utf-8')
  c.header('Cache-Control', 'public, max-age=604800')
  return c.text(key, 200)
}

/**
 * Mount SEO routes (public, no auth required)
 * Supports both IndexNow options:
 * - Option 1: /{key}.txt (if INDEXNOW_KEY_FILE env var is set)
 * - Option 2: /.well-known/indexnow or /indexnow.txt
 */
export function mountSeoRoutes(app: ParentApp) {
  // Sitemaps.
  // NOTE: /sitemap.xml is served as a static marketing sitemap (public/sitemap.xml)
  // and is NOT routed here — see SEO_HONO_PATHS in functions/[[path]].ts. Only the
  // dynamic template sitemap and the sitemap index are handled by Hono.
  app.get('/sitemap-index.xml', getSitemapIndex)
  app.get('/sitemap-templates.xml', getDynamicSitemap)

  // IndexNow key endpoints (try in order: Option 2 standard locations)
  app.get('/.well-known/indexnow', getIndexNowKey)
  app.get('/indexnow.txt', getIndexNowKey)

  // Option 1: Dynamic key file (if INDEXNOW_KEY_FILE configured)
  // Example: if INDEXNOW_KEY_FILE="e8964e65669d47a69dd02b32bfe2a64e"
  // serves at https://qesto.cc/e8964e65669d47a69dd02b32bfe2a64e.txt
  app.get('/:keyFile.txt', getIndexNowKeyFile)
}
