import { Hono } from 'hono'
import { safeLogContext } from '../../lib/log'
import { readKvJson, writeKvJson } from '../../lib/kv'
import { writeEvent } from '../../lib/observability'
import { checkKbAdminKey } from '../../lib/kb-admin-key'
import type { Env } from '../../types'
import { authMiddleware, type AuthVariables } from '../../middleware/auth'
import { adminMiddleware, type AdminVariables } from '../../middleware/admin'
import { deleteD1Rows, isValidRecord, writeD1Rows } from './kb-sync-d1'

export function mountKbSyncRoutes(app: Hono<{ Bindings: Env; Variables: AuthVariables & AdminVariables }>) {
  app.post('/kb-sync', async (c) => {
    const traceId = (c.get('trace_id') as string) || 'unknown'
    const startedAt = Date.now()
    const keyCheck = checkKbAdminKey(c.req.header('x-admin-key'), c.env.KB_ADMIN_KEY)
    if (!keyCheck.ok) {
      return c.json(
        {
          ok: false,
          error: { code: keyCheck.code, message: keyCheck.message },
          trace_id: traceId,
        },
        keyCheck.status,
      )
    }

    let vectors: unknown
    try {
      vectors = await c.req.json()
    } catch {
      return c.json(
        {
          ok: false,
          error: { code: 'invalid_body', message: 'Body must be valid JSON array' },
          trace_id: traceId,
        },
        400,
      )
    }

    if (!Array.isArray(vectors)) {
      return c.json(
        {
          ok: false,
          error: { code: 'invalid_body', message: 'Body must be an array of vectors' },
          trace_id: traceId,
        },
        400,
      )
    }

    const validVectors = vectors.filter(isValidRecord)

    if (validVectors.length === 0) {
      return c.json(
        {
          ok: false,
          error: { code: 'invalid_body', message: 'No valid vectors in payload' },
          trace_id: traceId,
        },
        400,
      )
    }

    try {
      const batchSize = 100
      let totalUpserted = 0
      let documentsUpserted = 0
      let chunksUpserted = 0
      let vectorsPruned = 0
      const prunedVectorIds: string[] = []
      let batchesFailed = 0
      let firstError: unknown

      // Each batch writes BOTH stores before the next one starts (audit #14).
      // Previously every Vectorize batch was upserted first and D1 was written
      // once at the end, so a failure in batch 3 of 10 left batches 1-2 in the
      // index with no D1 rows at all — vectors that match queries, occupy topK
      // slots, and then vanish during hydration.
      //
      // Vectorize only accepts {id, values, metadata}; strip the D1-only fields
      // (document/chunk) that travel in the same record. Records without those
      // fields (legacy vector-only payloads) are skipped by writeD1Rows,
      // preserving backward compatibility.
      for (let i = 0; i < validVectors.length; i += batchSize) {
        const batch = validVectors.slice(i, i + batchSize)
        try {
          await c.env.KB_VECTORIZE.upsert(
            batch.map((r) => ({ id: r.id, values: r.values, metadata: r.metadata })) as VectorizeVector[],
          )
          totalUpserted += batch.length

          if (c.env.DB) {
            const d1 = await writeD1Rows(c.env.DB, batch)
            documentsUpserted += d1.documentsUpserted
            chunksUpserted += d1.chunksUpserted
            prunedVectorIds.push(...d1.prunedVectorIds)
          }
        } catch (batchErr) {
          // Keep going: one bad batch should not discard the batches that
          // already landed consistently, and the response reports the count.
          batchesFailed++
          if (firstError === undefined) firstError = batchErr
          safeLogContext(batchErr, {
            traceId,
            route: '[admin] kb-sync/upsert-batch',
            errorClass: batchErr instanceof Error ? batchErr.name : 'UnknownError',
          })
        }
      }

      // A doc that shrank (10 chunks -> 4) leaves DOC#4..DOC#9 in Vectorize
      // forever. Those orphans still match queries, occupy topK slots, and then
      // vanish during hydration because D1 no longer has the row — so they
      // silently displace real results (audit #11). Best-effort: a failed prune
      // must not fail an otherwise successful sync; the next sync recomputes
      // the same ids from D1.
      if (prunedVectorIds.length > 0) {
        try {
          for (let i = 0; i < prunedVectorIds.length; i += batchSize) {
            await c.env.KB_VECTORIZE.deleteByIds(prunedVectorIds.slice(i, i + batchSize))
          }
          vectorsPruned = prunedVectorIds.length
        } catch (pruneErr) {
          safeLogContext(pruneErr, {
            traceId,
            route: '[admin] kb-sync/prune-vectors',
            errorClass: pruneErr instanceof Error ? pruneErr.name : 'UnknownError',
          })
        }
      }

      // Record sync timestamp for monitoring
      if (c.env.ACTIONS_KV) {
        await writeKvJson(c.env.ACTIONS_KV, 'kb_sync_metadata', {
          last_sync_at: Date.now(),
          vectors_upserted: totalUpserted,
          documents_upserted: documentsUpserted,
          chunks_upserted: chunksUpserted,
          vectors_pruned: vectorsPruned,
          batches_failed: batchesFailed,
          duration_ms: Date.now() - startedAt,
        })
      }

      // The KV key above holds only the LAST run and is overwritten every time,
      // so a degrading pipeline leaves no trace. Emit a datapoint per run so
      // chunk/upsert/error/duration trends are queryable (audit #19).
      writeEvent(c.env.METRICS_AE, {
        name: 'kb_sync.run',
        traceId,
        count: totalUpserted,
        value: batchesFailed,
        durationMs: Date.now() - startedAt,
        detail: `upserted=${totalUpserted} docs=${documentsUpserted} chunks=${chunksUpserted} pruned=${vectorsPruned} failed_batches=${batchesFailed}`,
      })

      // A partial sync must not report success — CI and the CLI both treat a
      // 200 as "the index is up to date". One envelope covers both outcomes so
      // the counts always describe exactly what landed.
      const partial = batchesFailed > 0
      return c.json(
        {
          ok: !partial,
          ...(partial
            ? {
                error: {
                  code: 'sync_partial',
                  message: `KB sync partially failed: ${batchesFailed} batch(es) errored — ${
                    firstError instanceof Error ? firstError.message : 'unknown error'
                  }`,
                },
              }
            : {}),
          data: {
            message: partial ? 'KB sync partially failed' : 'KB sync complete',
            vectors_upserted: totalUpserted,
            vectors_pruned: vectorsPruned,
            documents_upserted: documentsUpserted,
            chunks_upserted: chunksUpserted,
            batches_failed: batchesFailed,
            batches: Math.ceil(totalUpserted / batchSize),
          },
          trace_id: traceId,
        },
        partial ? 500 : 200,
      )
    } catch (err) {
      safeLogContext(err, { traceId: traceId, route: '[admin] kb-sync/upsert', errorClass: err instanceof Error ? err.name : 'UnknownError', statusCode: 500 })
      return c.json(
        {
          ok: false,
          error: {
            code: 'sync_error',
            message: `KB sync failed: ${err instanceof Error ? err.message : 'unknown error'}`,
          },
          trace_id: traceId,
        },
        500,
      )
    }
  })

  app.post('/kb-sync-delete', async (c) => {
    const traceId = (c.get('trace_id') as string) || 'unknown'
    const startedAt = Date.now()
    const keyCheck = checkKbAdminKey(c.req.header('x-admin-key'), c.env.KB_ADMIN_KEY)
    if (!keyCheck.ok) {
      return c.json(
        {
          ok: false,
          error: { code: keyCheck.code, message: keyCheck.message },
          trace_id: traceId,
        },
        keyCheck.status,
      )
    }

    let payload: unknown
    try {
      payload = await c.req.json()
    } catch {
      return c.json(
        {
          ok: false,
          error: { code: 'invalid_body', message: 'Body must be valid JSON' },
          trace_id: traceId,
        },
        400,
      )
    }

    if (!payload || typeof payload !== 'object' || !('vector_ids' in payload)) {
      return c.json(
        {
          ok: false,
          error: { code: 'invalid_body', message: 'Body must contain vector_ids array' },
          trace_id: traceId,
        },
        400,
      )
    }

    const vectorIds = (payload as Record<string, unknown>).vector_ids
    if (!Array.isArray(vectorIds) || !vectorIds.every((id): id is string => typeof id === 'string')) {
      return c.json(
        {
          ok: false,
          error: { code: 'invalid_body', message: 'vector_ids must be an array of strings' },
          trace_id: traceId,
        },
        400,
      )
    }

    if (vectorIds.length === 0) {
      return c.json(
        {
          ok: true,
          data: {
            message: 'No vectors to delete',
            vectors_deleted: 0,
            batches: 0,
          },
          trace_id: traceId,
        },
        200,
      )
    }

    try {
      const batchSize = 100
      let totalDeleted = 0

      for (let i = 0; i < vectorIds.length; i += batchSize) {
        const batch = vectorIds.slice(i, i + batchSize)
        await c.env.KB_VECTORIZE.deleteByIds(batch)
        totalDeleted += batch.length
      }

      // Keep D1 consistent with Vectorize: remove the chunk rows, then any
      // document left with zero chunks. vector_id == chunk_id == `${doc_id}#N`.
      let chunksDeleted = 0
      if (c.env.DB) {
        chunksDeleted = await deleteD1Rows(c.env.DB, vectorIds)
      }

      writeEvent(c.env.METRICS_AE, {
        name: 'kb_sync.delete',
        traceId,
        count: totalDeleted,
        durationMs: Date.now() - startedAt,
        detail: `deleted=${totalDeleted} chunks=${chunksDeleted}`,
      })

      // Record sync timestamp for monitoring
      if (c.env.ACTIONS_KV && totalDeleted > 0) {
        const metadata = (await readKvJson<Record<string, unknown>>(c.env.ACTIONS_KV, 'kb_sync_metadata')) ?? {}
        await writeKvJson(c.env.ACTIONS_KV, 'kb_sync_metadata', {
          ...metadata,
          last_sync_at: Date.now(),
          last_operation: 'delete',
        })
      }

      return c.json(
        {
          ok: true,
          data: {
            message: 'KB delete complete',
            vectors_deleted: totalDeleted,
            chunks_deleted: chunksDeleted,
            batches: Math.ceil(totalDeleted / batchSize),
          },
          trace_id: traceId,
        },
        200,
      )
    } catch (err) {
      safeLogContext(err, { traceId: traceId, route: '[admin] kb-sync/delete', errorClass: err instanceof Error ? err.name : 'UnknownError', statusCode: 500 })
      return c.json(
        {
          ok: false,
          error: {
            code: 'sync_error',
            message: `KB delete failed: ${err instanceof Error ? err.message : 'unknown error'}`,
          },
          trace_id: traceId,
        },
        500,
      )
    }
  })

  // Platform-admin only — the Ops tab reads this via api() with a Bearer token.
  // Previously unguarded, which leaked sync metadata to unauthenticated callers.
  app.get('/kb-sync/status', authMiddleware, adminMiddleware, async (c) => {
    if (!c.env.ACTIONS_KV) {
      return c.json(
        {
          ok: true,
          data: { message: 'KB sync status unavailable', last_sync_at: null },
        },
        200,
      )
    }

    const metadata = await readKvJson<Record<string, unknown>>(c.env.ACTIONS_KV, 'kb_sync_metadata')
    if (!metadata) {
      return c.json(
        {
          ok: true,
          data: { message: 'KB has not been synced', last_sync_at: null },
        },
        200,
      )
    }

    return c.json(
      {
        ok: true,
        data: metadata,
      },
      200,
    )
  })
}
