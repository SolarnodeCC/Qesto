# `functions/` — Cloudflare Pages Functions

Almost all API logic lives in [`api/`](./api/).

| Path | Purpose |
|------|---------|
| [`api/`](./api/) | Hono app, routes, SessionRoom DO |
| `[[path]].ts` | Catch-all → Hono |
| `seo-meta.ts` | SEO meta helpers |
| `*-auth.ts` | OAuth callback helpers (LinkedIn / Reddit / YouTube) |

See [`api/README.md`](./api/README.md).
