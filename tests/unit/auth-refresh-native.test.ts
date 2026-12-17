/**
 * Requirement: ADR-0042 amendment "Persistent native auth (iOS)".
 *
 * POST /api/auth/refresh rotates the session. The iOS Capacitor shell
 * (`capacitor://localhost`) keeps its JWT in the Keychain and rotates it here
 * on every launch, so only that origin gets the new token in the response body.
 * Browsers keep the HttpOnly-cookie model and see the same response as before.
 */
import { describe, expect, it } from 'vitest'
import { createApp } from '../../functions/api/app'
import { signJwt } from '../../functions/api/lib/jwt'
import { mintImpersonationToken } from '../../functions/api/lib/impersonation'
import { hashSessionToken, revokedSessionTokenKey } from '../../functions/api/lib/session-token'
import type { Env } from '../../functions/api/types'
import { KVMock } from '../helpers/kv-mock'
import { D1Mock } from '../helpers/d1-mock'

// jankurai:allow HLT-010-SECRET-SPRAWL reason="local HMAC signing key for test-only JWTs; length-padded to satisfy the 32-byte minimum, never used outside this suite" expires=2027-12-31
const SECRET = 'native-refresh-test-secret-at-least-32-bytes!'
const kv = () => new KVMock() as unknown as KVNamespace
const NATIVE = 'capacitor://localhost'

function makeEnv(overrides: Partial<Env> = {}): Env {
  return {
    ENV: 'production',
    PAGES_URL: 'https://qesto.cc',
    API_URL: 'https://qesto.cc',
    JWT_SECRET: SECRET,
    DB: new D1Mock() as unknown as D1Database,
    USERS_KV: kv(),
    SESSIONS_KV: kv(),
    TEAMS_KV: kv(),
    TEMPLATES_KV: kv(),
    DECISIONS_KV: kv(),
    AUDIT_KV: kv(),
    ACTIONS_KV: kv(),
    INTEGRATIONS_KV: kv(),
    ...overrides,
  } as unknown as Env
}

const jwtFor = (sub: string) => signJwt({ sub, email: `${sub}@example.com`, jti: crypto.randomUUID() }, SECRET, 3600)

async function refresh(env: Env, headers: Record<string, string>) {
  const res = await createApp().fetch(
    new Request('https://qesto.cc/api/auth/refresh', { method: 'POST', headers: { 'x-qesto-client': 'web', ...headers } }),
    env,
  )
  const body = (await res.json()) as { ok: boolean; data?: { refreshed: boolean; token?: string }; error?: { code: string } }
  return { res, body }
}

describe('POST /api/auth/refresh — native shell token rotation', () => {
  it('returns the rotated token in the body to the iOS shell origin', async () => {
    const env = makeEnv()
    const old = await jwtFor('u1')
    const { res, body } = await refresh(env, { origin: NATIVE, authorization: `Bearer ${old}` })

    expect(res.status).toBe(200)
    expect(body.data?.refreshed).toBe(true)
    expect(typeof body.data?.token).toBe('string')
    expect(body.data?.token).not.toBe(old)

    // The new token authenticates; the stored one is revoked.
    const app = createApp()
    const meNew = await app.fetch(
      new Request('https://qesto.cc/api/auth/me', { headers: { authorization: `Bearer ${body.data?.token}`, origin: NATIVE } }),
      env,
    )
    expect(meNew.status).toBe(200)
    const meOld = await app.fetch(
      new Request('https://qesto.cc/api/auth/me', { headers: { authorization: `Bearer ${old}`, origin: NATIVE } }),
      env,
    )
    expect(meOld.status).toBe(401)
  })

  it('does not put the token in the body for the web origin', async () => {
    const env = makeEnv()
    const { res, body } = await refresh(env, { origin: 'https://qesto.cc', cookie: `qesto_session=${await jwtFor('u1')}` })
    expect(res.status).toBe(200)
    expect(body.data).toEqual({ refreshed: true })
    // The browser still gets the rotated HttpOnly cookie.
    expect(res.headers.get('set-cookie') ?? '').toMatch(/qesto_session=.+HttpOnly/i)
  })

  it('does not put the token in the body when Origin is missing or look-alike', async () => {
    for (const origin of [undefined, 'capacitor://evil.example', 'https://localhost', 'null']) {
      const env = makeEnv()
      const headers: Record<string, string> = { authorization: `Bearer ${await jwtFor('u1')}` }
      if (origin) headers.origin = origin
      const { body } = await refresh(env, headers)
      expect(body.data?.token, `origin=${origin}`).toBeUndefined()
    }
  })

  it('revokes both the cookie token and the stored bearer when both are presented', async () => {
    const actions = kv()
    const env = makeEnv({ ACTIONS_KV: actions })
    const cookieJwt = await jwtFor('u1')
    const bearerJwt = await jwtFor('u1')
    const { res } = await refresh(env, {
      origin: NATIVE,
      cookie: `qesto_session=${cookieJwt}`,
      authorization: `Bearer ${bearerJwt}`,
    })
    expect(res.status).toBe(200)
    expect(await actions.get(revokedSessionTokenKey(await hashSessionToken(cookieJwt)))).toBe('1')
    expect(await actions.get(revokedSessionTokenKey(await hashSessionToken(bearerJwt)))).toBe('1')
  })

  it('does not revoke a bearer that belongs to another user', async () => {
    const actions = kv()
    const env = makeEnv({ ACTIONS_KV: actions })
    const mine = await jwtFor('u1')
    const someoneElses = await jwtFor('u2')
    const { res } = await refresh(env, {
      origin: NATIVE,
      cookie: `qesto_session=${mine}`,
      authorization: `Bearer ${someoneElses}`,
    })
    expect(res.status).toBe(200)
    expect(await actions.get(revokedSessionTokenKey(await hashSessionToken(mine)))).toBe('1')
    expect(await actions.get(revokedSessionTokenKey(await hashSessionToken(someoneElses)))).toBeNull()
  })

  it('marks the response no-store', async () => {
    const { res } = await refresh(makeEnv(), { origin: NATIVE, authorization: `Bearer ${await jwtFor('u1')}` })
    expect(res.headers.get('cache-control')).toMatch(/no-store/)
  })

  it('rejects a revoked token, so a replayed old copy cannot be rotated', async () => {
    const env = makeEnv()
    const old = await jwtFor('u1')
    await refresh(env, { origin: NATIVE, authorization: `Bearer ${old}` })
    const { res, body } = await refresh(env, { origin: NATIVE, authorization: `Bearer ${old}` })
    expect(res.status).toBe(401)
    expect(body.data).toBeUndefined()
  })

  it('refuses to exchange an impersonation token for an ordinary session', async () => {
    const actions = kv()
    const env = makeEnv({ ACTIONS_KV: actions, SEED_ADMIN_EMAIL: 'admin@example.com' } as Partial<Env>)
    const { token: impToken } = await mintImpersonationToken(env, {
      adminId: 'admin-1',
      adminEmail: 'admin@example.com',
      target: { id: 'target-user', email: 'target@example.com' },
    })
    const { res, body } = await refresh(env, { origin: NATIVE, cookie: `qesto_impersonation=${impToken}` })
    expect(res.status).toBe(403)
    expect(body.data).toBeUndefined()
    expect(res.headers.get('set-cookie')).toBeNull()
  })
})
