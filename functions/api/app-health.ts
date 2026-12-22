/**
 * Health probe helpers and GET /api/admin/health (DD-08).
 * Extracted from app.ts so createApp stays under the 500 LOC ceiling (#687).
 */
import type { Hono } from 'hono'
import { resolveCommit } from './lib/build-info'
import { getMultiRegionRoutingSnapshot } from './lib/multi-region'
import { summarizePlatformBindings } from './lib/platform-bindings'
import { readKvText } from './lib/kv'
import type { Env } from './types'
import type { AuthVariables } from './middleware/auth'
import type { PlanVariables } from './middleware/plan'
import type { AdminVariables } from './middleware/admin'
import type { RbacVariables } from './middleware/rbac'

type Vars = AuthVariables & PlanVariables & Partial<AdminVariables> & Partial<RbacVariables> & {
  parent_trace_id?: string
}

export type HealthChecks = { d1: string; kv: string; do: string }

export async function probeDependencies(env: Env): Promise<HealthChecks> {
  const settle = async (fn: () => Promise<unknown>): Promise<string> => {
    try {
      await fn()
      return 'ok'
    } catch (err) {
      return `error: ${err instanceof Error ? err.name : 'unknown'}`
    }
  }

  const [d1, kv, durableObject] = await Promise.all([
    env.DB ? settle(() => env.DB.prepare('SELECT 1').first()) : Promise.resolve('unconfigured'),
    env.ACTIONS_KV
      // Through lib/kv.ts like every other KV read (ADR-0068 ratchet) — the
      // wrapper still performs a real round-trip, so it probes the binding.
      ? settle(() => readKvText(env.ACTIONS_KV!, 'health:probe'))
      : Promise.resolve('unconfigured'),
    env.SESSION_ROOM
      ? settle(async () => {
          // Addressing the Durable Object id proves the binding resolves without
          // creating or waking a real session room.
          env.SESSION_ROOM.idFromName('health-probe')
        })
      : Promise.resolve('unconfigured'),
  ])

  return { d1, kv, do: durableObject }
}

export function registerHealthRoute(app: Hono<{ Bindings: Env; Variables: Vars }>) {
  // Health — no auth, cheap, always on.
  //
  // DD-08: the post-deploy verification in ci.yml reads `.data.checks.{d1,kv,do}`
  // from this endpoint. It previously read `.d1`/`.kv`/`.do`, which this handler
  // has never returned at any nesting level — so `jq` yielded null, the
  // comparison failed, and the deploy job's health step failed on EVERY release,
  // after the deploy and cache purge had already run. The step also verified
  // nothing about the dependencies it named. Both halves are fixed: the contract
  // is real probes, and tests/unit/health-contract.test.ts pins the shape so the
  // handler and the CI script cannot drift apart again.
  app.get('/api/admin/health', async (c) => {
    const colo = (c.req.raw as Request & { cf?: { colo?: string } }).cf?.colo ?? null
    const routing = await getMultiRegionRoutingSnapshot(c.env, colo)
    const checks = await probeDependencies(c.env)
    const bindings = summarizePlatformBindings(c.env)
    // `unconfigured` is a deployment-shape fact, not a runtime fault: it is the
    // normal state under Vitest and before bootstrap, and 503-ing on it would
    // make the endpoint useless everywhere but production. Only a binding that
    // exists and then FAILS is a degradation. The CI gate is stricter still — it
    // requires all three to be exactly 'ok', so a production deploy that loses a
    // binding is still caught there.
    const degraded = Object.values(checks).some((v) => v.startsWith('error'))
    return c.json(
      {
        ok: !degraded,
        data: {
          env: c.env.ENV,
          ts: Date.now(),
          region: colo,
          readRegion: routing.readRegion,
          writeRegion: routing.writeRegion,
          failoverActive: routing.failoverActive,
          multiRegion: routing.config,
          commit: resolveCommit(c.env),
          checks,
          // Binding/flag presence report (SESSION_ROOM, INSIGHTS_QUEUE,
          // INTEGRATION_ENABLED) for deploy smoke and operator audits. It is
          // informational: `checks` above stays the only thing that 503s.
          bindings,
          platformReady: bindings.ok,
        },
        trace_id: c.get('trace_id')!,
      },
      degraded ? 503 : 200,
    )
  })
}
