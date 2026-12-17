/**
 * Requirement: knowledge-base/specifications/domain/SPEC_BACKEND.md §Middleware stack — Origin validation on state-changing requests.
 */
import { describe, expect, it } from 'vitest'
import { createApp } from '../../functions/api/app'
import { signJwt } from '../../functions/api/lib/jwt'
import type { Env } from '../../functions/api/types'
import { D1Mock } from '../helpers/d1-mock'
import { KVMock } from '../helpers/kv-mock'

const TEST_JWT_SECRET = 'integration-test-secret-at-least-32-bytes!'

function kv(): KVNamespace {
  return new KVMock() as unknown as KVNamespace
}

function makeEnv(db: D1Mock): Env {
  return {
    ENV: 'dev',
    PAGES_URL: 'http://local',
    API_URL: 'http://local',
    JWT_SECRET: TEST_JWT_SECRET,
    DB: db as unknown as D1Database,
    USERS_KV: kv(),
    SESSIONS_KV: kv(),
    TEAMS_KV: kv(),
    TEMPLATES_KV: kv(),
    DECISIONS_KV: kv(),
    AUDIT_KV: kv(),
    ACTIONS_KV: kv(),
  } as unknown as Env
}

describe('CSRF / Origin validation', () => {
  it('rejects POST with a mismatched Origin header', async () => {
    const db = new D1Mock()
    const app = createApp()
    const env = makeEnv(db)
    const jwt = await signJwt({ sub: 'u1', email: 'u1@example.com' }, TEST_JWT_SECRET, 3600)

    const res = await app.fetch(
      new Request('http://local/api/sessions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `qesto_session=${jwt}`,
          origin: 'https://evil.example',
        },
        body: JSON.stringify({ title: 'attack' }),
      }),
      env,
    )
    expect(res.status).toBe(403)
    const body = (await res.json()) as { error: { code: string } }
    expect(body.error.code).toBe('forbidden_origin')
  })

  it('rejects PATCH with a mismatched Referer when no Origin is sent', async () => {
    const db = new D1Mock()
    const app = createApp()
    const env = makeEnv(db)
    const jwt = await signJwt({ sub: 'u1', email: 'u1@example.com' }, TEST_JWT_SECRET, 3600)

    const res = await app.fetch(
      new Request('http://local/api/sessions/abc', {
        method: 'PATCH',
        headers: {
          'content-type': 'application/json',
          cookie: `qesto_session=${jwt}`,
          referer: 'https://evil.example/page',
        },
        body: JSON.stringify({ title: 'x' }),
      }),
      env,
    )
    expect(res.status).toBe(403)
  })

  it('allows POST with a matching Origin', async () => {
    const db = new D1Mock()
    const app = createApp()
    const env = makeEnv(db)
    const jwt = await signJwt({ sub: 'u1', email: 'u1@example.com' }, TEST_JWT_SECRET, 3600)

    const res = await app.fetch(
      new Request('http://local/api/sessions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `qesto_session=${jwt}`,
          origin: 'http://local',
        },
        body: JSON.stringify({ title: 'good' }),
      }),
      env,
    )
    expect(res.status).toBe(201)
  })

  it('allows GET cross-origin (safe method)', async () => {
    const db = new D1Mock()
    const app = createApp()
    const env = makeEnv(db)
    // /api/version rather than /api/admin/health: this test is about CSRF
    // allowing safe methods cross-origin, and health now runs real dependency
    // probes (DD-08) whose outcome against a mock is irrelevant here. Asserting
    // on a route with no side conditions keeps the test about one thing.
    const res = await app.fetch(
      new Request('http://local/api/version', {
        headers: { origin: 'https://anywhere.example' },
      }),
      env,
    )
    expect(res.status).toBe(200)
  })

  // DD-24 (issue #896): header-less cookie mutations need the SPA marker.
  async function headerlessPost(extra: Record<string, string>) {
    const app = createApp()
    const env = makeEnv(new D1Mock())
    const jwt = await signJwt({ sub: 'u1', email: 'u1@example.com' }, TEST_JWT_SECRET, 3600)
    return app.fetch(
      new Request('http://local/api/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', cookie: `qesto_session=${jwt}`, ...extra },
        body: JSON.stringify({ title: 'cli' }),
      }),
      env,
    )
  }

  it('rejects a cookie-authenticated POST with no Origin, Referer or marker header', async () => {
    const res = await headerlessPost({})
    expect(res.status).toBe(403)
    const body = (await res.json()) as { error: { code: string } }
    expect(body.error.code).toBe('forbidden_origin')
  })

  it('allows a header-less cookie POST that carries the SPA marker header', async () => {
    const res = await headerlessPost({ 'x-qesto-client': 'web' })
    expect(res.status).toBe(201)
  })

  it('rejects a wrong marker value', async () => {
    const res = await headerlessPost({ 'x-qesto-client': 'evil' })
    expect(res.status).toBe(403)
  })

  it('does not apply the marker rule to Bearer-authenticated callers', async () => {
    const app = createApp()
    const env = makeEnv(new D1Mock())
    const jwt = await signJwt({ sub: 'u1', email: 'u1@example.com' }, TEST_JWT_SECRET, 3600)
    const res = await app.fetch(
      new Request('http://local/api/sessions', {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${jwt}` },
        body: JSON.stringify({ title: 'cli' }),
      }),
      env,
    )
    expect(res.status).toBe(201)
  })

  it('falls back to API_URL when PAGES_URL is missing', async () => {
    const db = new D1Mock()
    const app = createApp()
    const env = makeEnv(db)
    ;(env as unknown as { PAGES_URL?: string }).PAGES_URL = ''
    const jwt = await signJwt({ sub: 'u1', email: 'u1@example.com' }, TEST_JWT_SECRET, 3600)

    const res = await app.fetch(
      new Request('http://local/api/sessions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `qesto_session=${jwt}`,
          origin: 'http://local',
        },
        body: JSON.stringify({ title: 'fallback' }),
      }),
      env,
    )
    expect(res.status).toBe(201)
  })

  // Split-stack local dev (Vite on :5173 → `wrangler dev` API on :8787) is
  // allowed because the API itself answers on loopback. wrangler.toml ships
  // ENV="production", so this cannot key off ENV alone.
  it('allows localhost origin when the API is itself served from loopback', async () => {
    const db = new D1Mock()
    const app = createApp()
    const env = makeEnv(db)
    ;(env as unknown as { PAGES_URL: string; ENV: string }).PAGES_URL = 'https://qesto.cc'
    ;(env as unknown as { ENV: string }).ENV = 'production'
    const jwt = await signJwt({ sub: 'u1', email: 'u1@example.com' }, TEST_JWT_SECRET, 3600)

    const res = await app.fetch(
      new Request('http://localhost:8787/api/sessions', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: `qesto_session=${jwt}`,
          origin: 'http://localhost:5173',
        },
        body: JSON.stringify({ title: 'local-split' }),
      }),
      env,
    )
    expect(res.status).toBe(201)
  })

  // The same request against a DEPLOYED API is CSRF: a page on the victim's
  // localhost driving credentialed writes at production.
  it('rejects a localhost origin when the API is deployed', async () => {
    const db = new D1Mock()
    const app = createApp()
    const env = makeEnv(db)
    ;(env as unknown as { PAGES_URL: string; ENV: string }).PAGES_URL = 'https://qesto.cc'
    ;(env as unknown as { ENV: string }).ENV = 'production'
    const jwt = await signJwt({ sub: 'u1', email: 'u1@example.com' }, TEST_JWT_SECRET, 3600)

    const res = await app.fetch(
      new Request('https://qesto.cc/api/sessions', {
        method: 'POST',
        headers: {
          // text/plain keeps this a CORS "simple request" — no preflight fires,
          // so the CSRF middleware is the only control in the path.
          'content-type': 'text/plain',
          cookie: `qesto_session=${jwt}`,
          origin: 'http://localhost:5173',
        },
        body: JSON.stringify({ title: 'csrf' }),
      }),
      env,
    )
    expect(res.status).toBe(403)
    expect(((await res.json()) as { error: { code: string } }).error.code).toBe('forbidden_origin')
  })

  // DD-25 (#897): Pages previews used to be trusted by a `*.qesto.pages.dev`
  // regex, so any preview build could drive credentialed requests against
  // production. Only the API's own origin is trusted now.
  describe('preview origins (DD-25)', () => {
    function prodEnv(db: D1Mock): Env {
      return { ...makeEnv(db), ENV: 'production', PAGES_URL: 'https://qesto.cc', API_URL: 'https://qesto.cc' } as Env
    }

    async function post(url: string, origin: string, env: Env) {
      const jwt = await signJwt({ sub: 'u1', email: 'u1@example.com' }, TEST_JWT_SECRET, 3600)
      return createApp().fetch(
        new Request(url, {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: `qesto_session=${jwt}`, origin },
          body: JSON.stringify({ title: 't' }),
        }),
        env,
      )
    }

    it('rejects a preview origin calling the production API', async () => {
      const res = await post('https://qesto.cc/api/sessions', 'https://69bd9913.qesto.pages.dev', prodEnv(new D1Mock()))
      expect(res.status).toBe(403)
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('forbidden_origin')
      expect(res.headers.get('access-control-allow-origin')).toBeNull()
    })

    it('accepts a preview calling its own co-located Functions (same origin)', async () => {
      const res = await post('https://69bd9913.qesto.pages.dev/api/sessions', 'https://69bd9913.qesto.pages.dev', prodEnv(new D1Mock()))
      expect(res.status).not.toBe(403)
      expect(res.headers.get('access-control-allow-origin')).toBe('https://69bd9913.qesto.pages.dev')
    })

    it('rejects one preview calling another preview', async () => {
      const res = await post('https://aaaa1111.qesto.pages.dev/api/sessions', 'https://bbbb2222.qesto.pages.dev', prodEnv(new D1Mock()))
      expect(res.status).toBe(403)
    })
  })
  // ADR-0042 amendment 2026-12-17: the Capacitor iOS shell serves the bundle
  // from capacitor://localhost and calls https://qesto.cc cross-origin.
  describe('Capacitor native shell origin', () => {
    function prodEnv(db: D1Mock): Env {
      return { ...makeEnv(db), ENV: 'production', PAGES_URL: 'https://qesto.cc', API_URL: 'https://qesto.cc' } as Env
    }

    async function post(origin: string) {
      const jwt = await signJwt({ sub: 'u1', email: 'u1@example.com' }, TEST_JWT_SECRET, 3600)
      return createApp().fetch(
        new Request('https://qesto.cc/api/sessions', {
          method: 'POST',
          headers: { 'content-type': 'application/json', cookie: `qesto_session=${jwt}`, origin },
          body: JSON.stringify({ title: 't' }),
        }),
        prodEnv(new D1Mock()),
      )
    }

    it('accepts a POST from capacitor://localhost and echoes it in CORS', async () => {
      const res = await post('capacitor://localhost')
      expect(res.status).not.toBe(403)
      expect(res.headers.get('access-control-allow-origin')).toBe('capacitor://localhost')
      expect(res.headers.get('access-control-allow-credentials')).toBe('true')
    })

    it('answers the CORS preflight from capacitor://localhost', async () => {
      const res = await createApp().fetch(
        new Request('https://qesto.cc/api/sessions', {
          method: 'OPTIONS',
          headers: {
            origin: 'capacitor://localhost',
            'access-control-request-method': 'POST',
            'access-control-request-headers': 'content-type,x-qesto-client',
          },
        }),
        prodEnv(new D1Mock()),
      )
      expect(res.headers.get('access-control-allow-origin')).toBe('capacitor://localhost')
      expect(res.headers.get('access-control-allow-credentials')).toBe('true')
    })

    it('rejects other capacitor:// hosts and a cookie-carrying https://localhost request', async () => {
      for (const origin of ['capacitor://evil', 'https://localhost']) {
        const res = await post(origin)
        expect(res.status).toBe(403)
        expect(((await res.json()) as { error: { code: string } }).error.code).toBe('forbidden_origin')
        if (origin === 'capacitor://evil') {
          expect(res.headers.get('access-control-allow-origin')).toBeNull()
        } else {
          // https://localhost is the Bearer-only Android shell: CORS echoes it,
          // but never with credentials (see the Android describe below).
          expect(res.headers.get('access-control-allow-credentials')).toBeNull()
        }
      }
    })
  })

  // ADR-0042 amendment 2026-12-17 ("Android shell origin: Bearer-only"): the
  // Android Capacitor shell runs on https://localhost — an origin real
  // browsers also produce for local HTTPS dev servers. It gets CORS without
  // credentials and passes CSRF only when it carries no cookie.
  describe('Capacitor Android shell origin (Bearer-only)', () => {
    const ORIGIN = 'https://localhost'

    function prodEnv(): Env {
      return { ...makeEnv(new D1Mock()), ENV: 'production', PAGES_URL: 'https://qesto.cc', API_URL: 'https://qesto.cc' } as Env
    }

    async function bearer() {
      return signJwt({ sub: 'u1', email: 'u1@example.com' }, TEST_JWT_SECRET, 3600)
    }

    async function post(headers: Record<string, string>) {
      return createApp().fetch(
        new Request('https://qesto.cc/api/sessions', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: ORIGIN, ...headers },
          body: JSON.stringify({ title: 't' }),
        }),
        prodEnv(),
      )
    }

    async function expectForbidden(res: Response) {
      expect(res.status).toBe(403)
      expect(((await res.json()) as { error: { code: string } }).error.code).toBe('forbidden_origin')
    }

    it('lets a cookie-less Bearer POST through, with CORS but no credentials', async () => {
      const res = await post({ authorization: `Bearer ${await bearer()}` })
      expect(res.status).not.toBe(403)
      expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN)
      expect(res.headers.get('access-control-allow-credentials')).toBeNull()
    })

    it('lets an unauthenticated cookie-less POST through CSRF (login has nothing to forge)', async () => {
      const res = await createApp().fetch(
        new Request('https://qesto.cc/api/auth/password/login', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: ORIGIN },
          body: JSON.stringify({ email: 'nobody@example.com', password: 'x' }),
        }),
        prodEnv(),
      )
      const body = (await res.clone().json().catch(() => null)) as { error?: { code?: string } } | null
      expect(body?.error?.code).not.toBe('forbidden_origin')
    })

    it('rejects a POST carrying the session cookie (loopback CSRF), even with a Bearer header', async () => {
      const jwt = await bearer()
      await expectForbidden(await post({ cookie: `qesto_session=${jwt}` }))
      await expectForbidden(await post({ cookie: `qesto_session=${jwt}`, authorization: `Bearer ${jwt}` }))
    })

    it('rejects a POST carrying only the impersonation cookie or any other cookie', async () => {
      await expectForbidden(await post({ cookie: 'qesto_impersonation=x' }))
      await expectForbidden(await post({ cookie: 'unrelated=1' }))
    })

    it('rejects a text/plain simple-request POST with the cookie', async () => {
      const res = await createApp().fetch(
        new Request('https://qesto.cc/api/sessions', {
          method: 'POST',
          headers: { 'content-type': 'text/plain', origin: ORIGIN, cookie: `qesto_session=${await bearer()}` },
          body: JSON.stringify({ title: 't' }),
        }),
        prodEnv(),
      )
      await expectForbidden(res)
    })

    it('answers the preflight without Access-Control-Allow-Credentials', async () => {
      const res = await createApp().fetch(
        new Request('https://qesto.cc/api/sessions', {
          method: 'OPTIONS',
          headers: {
            origin: ORIGIN,
            'access-control-request-method': 'POST',
            'access-control-request-headers': 'content-type,authorization,x-qesto-client',
          },
        }),
        prodEnv(),
      )
      expect(res.headers.get('access-control-allow-origin')).toBe(ORIGIN)
      expect(res.headers.get('access-control-allow-credentials')).toBeNull()
    })

    it('never grants credentialed CORS reads to https://localhost', async () => {
      const res = await createApp().fetch(
        new Request('https://qesto.cc/api/auth/me', {
          method: 'GET',
          headers: { origin: ORIGIN, cookie: `qesto_session=${await bearer()}` },
        }),
        prodEnv(),
      )
      expect(res.headers.get('access-control-allow-credentials')).toBeNull()
    })

    it('does not widen to other loopback HTTPS ports', async () => {
      const res = await createApp().fetch(
        new Request('https://qesto.cc/api/sessions', {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin: 'https://localhost:8443', authorization: `Bearer ${await bearer()}` },
          body: JSON.stringify({ title: 't' }),
        }),
        prodEnv(),
      )
      await expectForbidden(res)
      expect(res.headers.get('access-control-allow-origin')).toBeNull()
    })

    it('keeps the iOS shell and the frontend origin credentialed', async () => {
      for (const origin of ['capacitor://localhost', 'https://qesto.cc']) {
        const res = await createApp().fetch(
          new Request('https://qesto.cc/api/sessions', {
            method: 'OPTIONS',
            headers: { origin, 'access-control-request-method': 'POST' },
          }),
          prodEnv(),
        )
        expect(res.headers.get('access-control-allow-origin')).toBe(origin)
        expect(res.headers.get('access-control-allow-credentials')).toBe('true')
      }
    })
  })
})

