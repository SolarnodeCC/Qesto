/**
 * D1 write/delete helpers for KB sync (kb_documents + kb_chunks).
 * Extracted from kb-sync.ts so the route module stays under the 500 LOC ceiling (#687).
 */
import type { KbSyncChunkFields, KbSyncDocumentFields } from '../../types/knowledge-base'

/** A validated sync record (vector fields always present; D1 fields optional). */
export type ValidRecord = {
  id: string
  values: number[]
  metadata: Record<string, unknown>
  document?: KbSyncDocumentFields
  chunk?: KbSyncChunkFields
}

export function isValidRecord(v: unknown): v is ValidRecord {
  return (
    !!v &&
    typeof (v as ValidRecord).id === 'string' &&
    Array.isArray((v as ValidRecord).values) &&
    typeof (v as ValidRecord).metadata === 'object' &&
    (v as ValidRecord).metadata !== null
  )
}

/**
 * Write the D1 side of the sync (kb_documents + kb_chunks) for records that
 * carry the document/chunk fields. Idempotent: documents and chunks upsert by
 * primary key, and stale chunks (from a doc that shrank) are pruned using the
 * authoritative `chunk_count`.
 *
 * Returns the doc/chunk row counts AND the chunk_ids pruned from D1, so the
 * caller can delete the matching vectors. chunk_id == vector id, and Vectorize
 * has no equivalent of the `chunk_index >= chunk_count` prune (audit #11).
 *
 * Why both stores: `kb_search` hydrates chunk text / file_path / title from D1
 * (kbVectorRepository.hydrateChunks). A vector with no D1 row is skipped during
 * hydration and never surfaces — so D1 must be populated with the vectors.
 */
export async function writeD1Rows(
  db: D1Database,
  records: ValidRecord[],
): Promise<{ documentsUpserted: number; chunksUpserted: number; prunedVectorIds: string[] }> {
  // De-dupe documents by doc_id (the fields repeat across a doc's chunks).
  const docsById = new Map<string, { docId: string; doc: KbSyncDocumentFields }>()
  const chunkStatements: D1PreparedStatement[] = []

  const DOC_SQL = `INSERT INTO kb_documents
      (doc_id, file_path, type, domain, category, status, version, owner, title,
       tags_json, relates_to_json, size_bytes, doc_hash, chunk_count, created_at, updated_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, ?14, ?15, ?16)
    ON CONFLICT(doc_id) DO UPDATE SET
      file_path = excluded.file_path, type = excluded.type, domain = excluded.domain,
      category = excluded.category, status = excluded.status, version = excluded.version,
      owner = excluded.owner, title = excluded.title, tags_json = excluded.tags_json,
      relates_to_json = excluded.relates_to_json, size_bytes = excluded.size_bytes,
      doc_hash = excluded.doc_hash, chunk_count = excluded.chunk_count,
      updated_at = excluded.updated_at`

  const CHUNK_SQL = `INSERT INTO kb_chunks
      (chunk_id, doc_id, chunk_index, heading_path, start_line, end_line, text,
       token_estimate, chunk_hash, vector_id, embedded_at)
    VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)
    ON CONFLICT(chunk_id) DO UPDATE SET
      doc_id = excluded.doc_id, chunk_index = excluded.chunk_index,
      heading_path = excluded.heading_path, start_line = excluded.start_line,
      end_line = excluded.end_line, text = excluded.text,
      token_estimate = excluded.token_estimate, chunk_hash = excluded.chunk_hash,
      vector_id = excluded.vector_id, embedded_at = excluded.embedded_at`

  const PRUNE_SQL = `DELETE FROM kb_chunks WHERE doc_id = ?1 AND chunk_index >= ?2`
  for (const r of records) {
    const docId = typeof r.metadata.doc_id === 'string' ? r.metadata.doc_id : undefined
    if (!docId || !r.document || !r.chunk) continue

    docsById.set(docId, { docId, doc: r.document })
    const c = r.chunk
    chunkStatements.push(
      db
        .prepare(CHUNK_SQL)
        .bind(
          r.id, // chunk_id == vector id
          docId,
          c.chunk_index,
          c.heading_path,
          c.start_line,
          c.end_line,
          c.text,
          c.token_estimate,
          c.chunk_hash,
          r.id, // vector_id == chunk_id
          c.embedded_at,
        ),
    )
  }

  if (docsById.size === 0) return { documentsUpserted: 0, chunksUpserted: 0, prunedVectorIds: [] }

  const docStatements: D1PreparedStatement[] = []
  const pruneStatements: D1PreparedStatement[] = []
  for (const { docId, doc } of docsById.values()) {
    docStatements.push(
      db
        .prepare(DOC_SQL)
        .bind(
          docId,
          doc.file_path,
          doc.type,
          doc.domain,
          doc.category ?? null,
          doc.status,
          doc.version ?? null,
          doc.owner ?? null,
          doc.title,
          JSON.stringify(doc.tags ?? []),
          JSON.stringify(doc.relates_to ?? []),
          doc.size_bytes,
          doc.doc_hash,
          doc.chunk_count,
          doc.created_at,
          doc.updated_at,
        ),
    )
    // Prune chunks left over from a previous, longer version of this doc.
    pruneStatements.push(db.prepare(PRUNE_SQL).bind(docId, doc.chunk_count))
  }

  // Documents first (chunks FK-reference kb_documents), then chunks, then prune.
  await db.batch(docStatements)
  await db.batch(chunkStatements)

  // Identify the chunks the prune is about to remove, BEFORE removing them —
  // afterwards there is no record of which vector ids became orphans.
  const prunedVectorIds: string[] = []
  // Keyset-paged by chunk_index (DD-14) so a document that shrank a lot
  // cannot pull an unbounded row set into one read.
  const STALE_PAGE = 500
  for (const { docId, doc } of docsById.values()) {
    let from = doc.chunk_count
    for (;;) {
      const { results } = await db
        .prepare(
          `SELECT chunk_id, chunk_index FROM kb_chunks WHERE doc_id = ?1 AND chunk_index >= ?2 ORDER BY chunk_index LIMIT ${STALE_PAGE}`,
        )
        .bind(docId, from)
        .all<{ chunk_id: string; chunk_index: number }>()
      const rows = results ?? []
      for (const row of rows) prunedVectorIds.push(row.chunk_id)
      if (rows.length < STALE_PAGE) break
      from = rows[rows.length - 1].chunk_index + 1
    }
  }

  await db.batch(pruneStatements)

  return {
    documentsUpserted: docStatements.length,
    chunksUpserted: chunkStatements.length,
    prunedVectorIds,
  }
}

/**
 * Delete chunk rows by chunk_id, then drop any parent document left with zero
 * chunks. Mirrors the Vectorize delete so the two stores don't drift. Returns
 * the number of chunk rows targeted for deletion.
 */
export async function deleteD1Rows(db: D1Database, chunkIds: string[]): Promise<number> {
  if (chunkIds.length === 0) return 0

  // chunk_id == `${doc_id}#${index}` — derive the affected doc_ids.
  const docIds = new Set<string>()
  for (const id of chunkIds) {
    const hash = id.lastIndexOf('#')
    if (hash > 0) docIds.add(id.slice(0, hash))
  }

  const batchSize = 100
  for (let i = 0; i < chunkIds.length; i += batchSize) {
    const batch = chunkIds.slice(i, i + batchSize)
    const placeholders = batch.map((_, j) => `?${j + 1}`).join(',')
    await db
      .prepare(`DELETE FROM kb_chunks WHERE chunk_id IN (${placeholders})`)
      .bind(...batch)
      .run()
  }

  // Remove now-orphaned documents (no remaining chunks).
  const orphanCleanup: D1PreparedStatement[] = []
  for (const docId of docIds) {
    orphanCleanup.push(
      db
        .prepare(
          `DELETE FROM kb_documents
            WHERE doc_id = ?1
              AND NOT EXISTS (SELECT 1 FROM kb_chunks WHERE kb_chunks.doc_id = ?1)`,
        )
        .bind(docId),
    )
  }
  if (orphanCleanup.length > 0) await db.batch(orphanCleanup)

  return chunkIds.length
}
