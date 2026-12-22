// Edge-side SEO source of truth for the SPA shell.
//
// Qesto is a client-rendered SPA: functions/[[path]].ts serves the same static
// index.html for every route, and src/components/PageSeo.tsx only corrects the
// <head> after React mounts. Non-JS crawlers (and `curl -A Googlebot`) therefore
// saw the homepage title/description/canonical on EVERY route — telling search
// engines each subpage *is* the homepage (Finding 1).
//
// This module is the static, per-route metadata the catch-all function injects
// into the shell at the edge via HTMLRewriter, so the server-returned HTML
// differs per route before any JS runs.
//
// PARITY: values mirror each page's <PageSeo .../> props. For pages whose PageSeo
// reads i18n (use-cases, templates gallery, marketplace, trust/soc2, partner/sla)
// the ENGLISH strings are inlined here from public/locales/en/{common,solutions}.json.
// Keep them in sync; tests/unit/route-seo.test.ts guards sitemap coverage.

import type { Env } from './api/types'
import { getTemplate } from './api/lib/templates-kv'

import { CANONICAL_ORIGIN, ROUTE_SEO, type RouteSeo } from './seo-meta-routes'

export { CANONICAL_ORIGIN, ROUTE_SEO, type RouteSeo, type SeoJsonLd } from './seo-meta-routes'

// Cross-linking nav reused in every no-JS fallback so link equity flows between
// the marketing pages even for crawlers that don't execute JS. Mirrors the
// primary nav baked into index.html.
const INTERNAL_LINKS: ReadonlyArray<{ href: string; label: string }> = [
  { href: '/pricing', label: 'Pricing & anonymity modes' },
  { href: '/compare', label: 'Compare Qesto alternatives' },
  { href: '/vs/mentimeter', label: 'Qesto vs Mentimeter' },
  { href: '/features/live-polling', label: 'Live polling' },
  { href: '/features/ai-insights', label: 'AI insights' },
  { href: '/use-cases/workshops', label: 'Workshops' },
  { href: '/templates', label: 'Templates' },
]

export function resolveRouteSeo(pathname: string): RouteSeo | null {
  const normalized = pathname !== '/' && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname

  const exact = ROUTE_SEO[normalized]
  if (exact) return exact

  const segments = normalized.split('/').filter(Boolean)
  if (segments.length === 2 && segments[0] === 'templates') {
    const gallery = ROUTE_SEO['/templates']
    return { ...gallery, canonicalPath: normalized }
  }

  return null
}

/**
 * Async enrichment for template detail pages (MKTP-014): fetch the real
 * template so crawlers and social scrapers get per-page title/description/H1
 * instead of the gallery boilerplate every detail URL used to share. Missing or
 * discarded ids return a noindex variant so dead URLs de-index. Returns null
 * when the path isn't a template detail page or the stores are unavailable
 * (caller falls back to the sync resolver).
 */
export async function resolveTemplateDetailSeo(
  pathname: string,
  env: Env,
): Promise<RouteSeo | null> {
  const normalized = pathname !== '/' && pathname.endsWith('/') ? pathname.slice(0, -1) : pathname
  const segments = normalized.split('/').filter(Boolean)
  if (segments.length !== 2 || segments[0] !== 'templates') return null
  if (!env.DB || !env.MARKETING_KV) return null

  const gallery = ROUTE_SEO['/templates']
  try {
    const template = await getTemplate(env.DB, env.MARKETING_KV, segments[1])
    if (!template || template.isDiscarded || !template.isPublic) {
      return { ...gallery, canonicalPath: normalized, noindex: true }
    }
    const title = template.title.en || gallery.title
    const purpose = template.purpose.en || gallery.description
    const detailUrl = `https://qesto.cc${normalized}`
    return {
      title: `${title} — Qesto Template`,
      description: purpose,
      canonicalPath: normalized,
      h1: title,
      intro: purpose,
      jsonLd: [
        {
          '@context': 'https://schema.org',
          '@type': 'BreadcrumbList',
          itemListElement: [
            {
              '@type': 'ListItem',
              position: 1,
              name: 'Templates',
              item: 'https://qesto.cc/templates',
            },
            {
              '@type': 'ListItem',
              position: 2,
              name: title,
              item: detailUrl,
            },
          ],
        },
        {
          '@context': 'https://schema.org',
          '@type': 'CreativeWork',
          name: title,
          description: purpose,
          url: detailUrl,
          keywords: `${template.industry}, ${template.theme}, ${template.topic}, template, session`,
          about: {
            '@type': 'Thing',
            name: template.industry.replace(/-/g, ' '),
          },
          author: {
            '@type': 'Organization',
            name: 'Qesto',
          },
          datePublished: template.createdAt,
          dateModified: template.updatedAt,
          inLanguage: 'en',
        },
      ],
    }
  } catch {
    // On any store error, leave the gallery-default meta (better than 500ing the shell).
    return { ...gallery, canonicalPath: normalized }
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Build the no-JS body fallback for a route. Mirrors the inline-style pattern in
 * index.html (CSP allows 'unsafe-inline' for style-src). createRoot().render()
 * clears these children when React mounts, so JS visitors get the full app while
 * crawlers/tools that don't execute JS read a true per-route H1, lead copy, and
 * internal links. Returned as a trusted HTML string (inserted with { html: true }).
 */
export function renderFallbackHtml(seo: RouteSeo): string {
  const paragraphs = Array.isArray(seo.intro) ? seo.intro : [seo.intro]
  const intro = paragraphs
    .map(
      (p) =>
        `<p style="font-size: 18px; line-height: 1.55; margin: 0 0 24px">${escapeHtml(p)}</p>`,
    )
    .join('')
  const links = INTERNAL_LINKS.map(
    (l) => `<li><a href="${l.href}">${escapeHtml(l.label)}</a></li>`,
  ).join('')

  return `<main style="max-width: 760px; margin: 0 auto; padding: 64px 24px; font-family: system-ui, sans-serif">
        <h1 style="font-size: 40px; line-height: 1.1; margin: 0 0 16px">${escapeHtml(seo.h1)}</h1>
        ${intro}
        <nav aria-label="Primary">
          <ul style="line-height: 1.8">${links}</ul>
        </nav>
        <p><a href="/login">Launch your next session</a></p>
      </main>`
}

function escapeAttr(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
}

// HTMLRewriter element handlers. HTMLRewriter is a built-in global in the
// Workers/Pages runtime, so no dependency is needed.
class SetText {
  constructor(private readonly value: string) {}
  element(element: Element) {
    // Default html:false → content is HTML-escaped (matches the &amp; in the shell title).
    element.setInnerContent(this.value)
  }
}

class SetAttr {
  constructor(
    private readonly attr: string,
    private readonly value: string,
  ) {}
  element(element: Element) {
    element.setAttribute(this.attr, this.value)
  }
}

class SetInnerHtml {
  constructor(private readonly html: string) {}
  element(element: Element) {
    element.setInnerContent(this.html, { html: true })
  }
}

// Appends the meta tags PageSeo adds client-side that aren't present in the
// static shell. og:title/og:description/og:url already exist in the shell and are
// rewritten in place, so they are intentionally NOT appended here (no duplicates).
class AppendExtraHead {
  constructor(private readonly seo: RouteSeo) {}
  element(element: Element) {
    const tags = [
      `<meta name="twitter:title" content="${escapeAttr(this.seo.title)}" />`,
      `<meta name="twitter:description" content="${escapeAttr(this.seo.description)}" />`,
    ]
    if (this.seo.ogImage) {
      const imageUrl = `${CANONICAL_ORIGIN}${this.seo.ogImage}`
      tags.push(`<meta property="og:image" content="${escapeAttr(imageUrl)}" />`)
      tags.push(`<meta name="twitter:image" content="${escapeAttr(imageUrl)}" />`)
    }
    // robots is rewritten in-place on the existing shell <meta name="robots"> —
    // do not append a second tag here.
    //
    // JSON-LD: do NOT append extra <script type="application/ld+json"> tags here.
    // public/_headers pins script-src to a sha256 of the shell's static JSON-LD
    // (index.html) so every additional inline script is blocked by CSP and
    // floods the console on marketing pages. Per-route FAQ/schema stays in
    // ROUTE_SEO.jsonLd for future nonce-based CSP; crawlers still get the
    // Organization/WebSite/SoftwareApplication graph from the shell.
    element.append(tags.join('\n    '), { html: true })
  }
}

class SetRobotsNoindex {
  element(element: Element) {
    element.setAttribute('content', 'noindex, nofollow')
  }
}

/**
 * Rewrite the static index.html shell so the server-returned HTML carries this
 * route's own <head> metadata and no-JS body fallback (Finding 1). Returns the
 * original response untouched for non-HTML responses or unmapped (app/noindex)
 * routes. HTMLRewriter.transform preserves status + headers, so the
 * public/_headers cache rules still apply.
 */
export async function injectRouteSeo(response: Response, pathname: string, env?: Env): Promise<Response> {
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('text/html')) return response

  // Template detail pages get real per-page metadata fetched from the registry
  // (MKTP-014); everything else uses the static per-route table.
  let seo = resolveRouteSeo(pathname)
  if (env) {
    const enriched = await resolveTemplateDetailSeo(pathname, env)
    if (enriched) seo = enriched
  }
  if (!seo) return response

  const canonicalUrl = `${CANONICAL_ORIGIN}${seo.canonicalPath}`

  return new HTMLRewriter()
    .on('title', new SetText(seo.title))
    .on('meta[name="description"]', new SetAttr('content', seo.description))
    .on('link[rel="canonical"]', new SetAttr('href', canonicalUrl))
    .on('meta[property="og:title"]', new SetAttr('content', seo.title))
    .on('meta[property="og:description"]', new SetAttr('content', seo.description))
    .on('meta[property="og:url"]', new SetAttr('content', canonicalUrl))
    .on('meta[name="robots"]', new SetAttr('content', seo.noindex ? 'noindex, nofollow' : 'index, follow, noimageai'))
    .on('head', new AppendExtraHead(seo))
    .on('div#root', new SetInnerHtml(renderFallbackHtml(seo)))
    .transform(response)
}

const NOT_FOUND_SEO: RouteSeo = {
  title: 'Page not found — Qesto',
  description: 'This page does not exist on Qesto.',
  canonicalPath: '/',
  h1: 'Page not found',
  intro: 'The page you requested is not available. Return to the homepage to continue.',
  noindex: true,
}

/**
 * Serve the SPA shell as an HTML 404 (not JSON) so crawlers and browsers get a
 * proper document. Sets noindex and a no-JS fallback body (audit C2).
 */
export async function injectNotFoundSeo(response: Response): Promise<Response> {
  const contentType = response.headers.get('content-type') ?? ''
  if (!contentType.includes('text/html')) {
    return new Response(response.body, { status: 404, headers: response.headers })
  }

  const rewritten = new HTMLRewriter()
    .on('title', new SetText(NOT_FOUND_SEO.title))
    .on('meta[name="description"]', new SetAttr('content', NOT_FOUND_SEO.description))
    .on('meta[name="robots"]', new SetRobotsNoindex())
    .on('meta[property="og:title"]', new SetAttr('content', NOT_FOUND_SEO.title))
    .on('meta[property="og:description"]', new SetAttr('content', NOT_FOUND_SEO.description))
    .on('head', new AppendExtraHead(NOT_FOUND_SEO))
    .on('div#root', new SetInnerHtml(renderFallbackHtml(NOT_FOUND_SEO)))
    .transform(response)

  // HTMLRewriter preserves the upstream 200 from Pages SPA fallback — force 404.
  return new Response(rewritten.body, {
    status: 404,
    headers: rewritten.headers,
  })
}
