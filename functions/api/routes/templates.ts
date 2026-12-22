// Template system — Qesto curated templates + customer-created templates.
//
// Routes:
//   GET    /api/templates           list all Qesto (public) templates; supports ?category= filter
//   GET    /api/templates/:id       fetch single Qesto template with full question definitions
//   GET    /api/templates/mine      list current user's saved templates (auth required)
//   POST   /api/templates/mine      save a session as a template (auth required)
//   DELETE /api/templates/mine/:id  delete own template (auth required)

import { Hono } from 'hono'
import { errorResponse } from '../lib/error-handler'
import { ulid } from '../lib/ulid'
import { readKvText, writeKvJson } from '../lib/kv'
import { authMiddleware, type AuthVariables } from '../middleware/auth'
import type { PlanVariables } from '../middleware/plan'
import { validateBody } from '../lib/request-validation'
import { CreateTemplateSchema, UpdateTemplateSchema } from '../lib/domain-schemas'
import { validateKvJson, TemplateIdArraySchema, CustomerTemplateSchema, PollOptionArraySchema } from '../lib/protocol-schemas'
import type { Env, Question } from '../types'

type Vars = AuthVariables & PlanVariables

import { SEED_TEMPLATES, type CustomerTemplate, type QuestoTemplate } from './templates-seed'

export function mountTemplateRoutes(parent: Hono<{ Bindings: Env; Variables: Vars }>) {
  const app = new Hono<{ Bindings: Env; Variables: Vars }>()

  // GET /api/templates — list all Qesto templates (public, no auth).
  // Seed templates are served straight from the in-memory constant; the old
  // ensureSeedTemplates() KV copies were written but never read (MKTP-018).
  app.get('/', async (c) => {
    const category = c.req.query('category')
    const templates: QuestoTemplate[] = []

    for (const tmpl of SEED_TEMPLATES) {
      if (!category || tmpl.category === category) {
        templates.push(tmpl)
      }
    }

    return c.json({
      ok: true,
      data: { templates },
      trace_id: c.get('trace_id'),
    })
  })

  // GET /api/templates/mine — list current user's saved templates (auth required)
  app.get('/mine', authMiddleware, async (c) => {
    const user = c.get('user')
    const userId = user.sub
    const templates: CustomerTemplate[] = []

    // Scan KV for customer_template:{userId}:*
    // (KV list API is not available in Workers, so we check a known key pattern)
    // For Phase 1, we'll store templates with sequential IDs.
    const listKey = `customer_templates_list:${userId}`
    const listRaw = await readKvText(c.env.TEMPLATES_KV, listKey)
    const list = validateKvJson(listRaw, TemplateIdArraySchema) ?? []

    for (const templateId of list) {
      const key = `customer_template:${userId}:${templateId}`
      const raw = await readKvText(c.env.TEMPLATES_KV, key)
      if (raw) {
        const template = validateKvJson(raw, CustomerTemplateSchema) as CustomerTemplate | null
        if (template && !template.archivedAt) {
          templates.push(template)
        }
      }
    }

    return c.json({
      ok: true,
      data: { templates },
      trace_id: c.get('trace_id'),
    })
  })

  // POST /api/templates/mine — save a session as a template (auth required)
  // Expects: { sessionId: string, name: string, description?: string }
  app.post('/mine', authMiddleware, async (c) => {
    const user = c.get('user')
    const userId = user.sub

    const validated = await validateBody(c, CreateTemplateSchema)
    if ('error' in validated) return validated.error
    const { sessionId, name, description = '' } = validated.data

    // Fetch session and its questions
    const sessionRow = await c.env.DB
      .prepare(
        `SELECT id, owner_id, code, title, status, anonymity,
                created_at, started_at, closed_at, archived_at
           FROM sessions
          WHERE id = ?1 AND owner_id = ?2`,
      )
      .bind(sessionId, userId)
      .first()

    if (!sessionRow) {
      return errorResponse(c, 404, 'not_found', 'Session not found')
    }

    const { results: questionRows } = await c.env.DB
      .prepare(
        `SELECT id, session_id, position, kind, prompt, options_json, created_at
           FROM questions
          WHERE session_id = ?1
          ORDER BY position ASC`,
      )
      .bind(sessionId)
      .all()

    const questions = (questionRows ?? []).map((row: Record<string, unknown>) => {
      let options: Array<{ id: string; label: string }> = []
      try {
        options = validateKvJson(row.options_json as string, PollOptionArraySchema) ?? []
      } catch {
        options = []
      }
      return {
        kind: row.kind as Question['kind'],
        prompt: row.prompt as string,
        options,
      }
    })

    // Create template
    const templateId = ulid()
    const template: CustomerTemplate = {
      id: templateId,
      type: 'customer',
      userId,
      name,
      description,
      category: 'custom',
      topic: 'customer',
      previewAlt: `Customer template preview for ${name}`,
      questions,
      createdAt: Date.now(),
    }

    // Store template. User-authored content carries NO TTL — the previous
    // 1-year expirationTtl silently deleted saved templates (MKTP-004).
    const key = `customer_template:${userId}:${templateId}`
    await writeKvJson(c.env.TEMPLATES_KV, key, template)

    // Update list
    const listKey = `customer_templates_list:${userId}`
    const listRaw = await readKvText(c.env.TEMPLATES_KV, listKey)
    const list = validateKvJson(listRaw, TemplateIdArraySchema) ?? []
    list.push(templateId)
    await writeKvJson(c.env.TEMPLATES_KV, listKey, list)

    return c.json(
      {
        ok: true,
        data: { template },
        trace_id: c.get('trace_id'),
      },
      201,
    )
  })

  // PATCH /api/templates/mine/:id -- update name/description/scope (auth required).
  // ENTERPRISE-POLISH s6a/s6b + pipeline audit MKTP-003: each update snapshots
  // the prior version (rollback-capable), parentId references that snapshot,
  // and an optional expectedVersion gives optimistic concurrency (409 when a
  // concurrent edit won).
  app.patch('/mine/:id', authMiddleware, async (c) => {
    const user = c.get('user')
    const userId = user.sub
    const templateId = c.req.param('id')

    const validated = await validateBody(c, UpdateTemplateSchema)
    if ('error' in validated) return validated.error
    const { name, description, scope, ownedByTeamId, expectedVersion } = validated.data

    const key = `customer_template:${userId}:${templateId}`
    const raw = await readKvText(c.env.TEMPLATES_KV, key)
    if (!raw) {
      return errorResponse(c, 404, 'not_found', 'Template not found')
    }
    const existing = validateKvJson(raw, CustomerTemplateSchema) as CustomerTemplate | null
    if (!existing || existing.archivedAt) {
      return errorResponse(c, existing ? 404 : 500, existing ? 'not_found' : 'invalid_state',
        existing ? 'Template not found' : 'Corrupted template record')
    }

    const currentVersion = existing.version ?? 1
    if (expectedVersion !== undefined && expectedVersion !== currentVersion) {
      return errorResponse(c, 409, 'version_conflict',
        `Template was modified by another request (current version ${currentVersion})`)
    }

    // Preserve the outgoing version before overwriting so edits never destroy
    // user content. Snapshots carry no TTL, like the live record.
    const snapshotKey = `customer_template_v:${userId}:${templateId}:${currentVersion}`
    await writeKvJson(c.env.TEMPLATES_KV, snapshotKey, existing)

    const updated: CustomerTemplate = {
      ...existing,
      ...(name !== undefined ? { name } : {}),
      ...(description !== undefined ? { description: description.trim() } : {}),
      ...(scope !== undefined ? { scope } : {}),
      ...(ownedByTeamId !== undefined ? { ownedByTeamId } : {}),
      version: currentVersion + 1,
      parentId: `${templateId}@v${currentVersion}`,
      updatedAt: Date.now(),
    }
    await writeKvJson(c.env.TEMPLATES_KV, key, updated)
    return c.json({ ok: true, data: { template: updated }, trace_id: c.get('trace_id') })
  })

  // DELETE /api/templates/mine/:id -- archive own template (auth required).
  // Soft delete (MKTP-004): the record is kept with archivedAt set and simply
  // drops out of GET /mine, preserving history instead of hard-deleting.
  app.delete('/mine/:id', authMiddleware, async (c) => {
    const user = c.get('user')
    const userId = user.sub
    const templateId = c.req.param('id')

    const key = `customer_template:${userId}:${templateId}`
    const raw = await readKvText(c.env.TEMPLATES_KV, key)

    if (!raw) {
      return errorResponse(c, 404, 'not_found', 'Template not found')
    }
    const existing = validateKvJson(raw, CustomerTemplateSchema) as CustomerTemplate | null
    if (!existing || existing.archivedAt) {
      return errorResponse(c, 404, 'not_found', 'Template not found')
    }

    const archived: CustomerTemplate = { ...existing, archivedAt: Date.now() }
    await writeKvJson(c.env.TEMPLATES_KV, key, archived)

    return c.json({
      ok: true,
      data: { id: templateId },
      trace_id: c.get('trace_id'),
    })
  })

  // GET /api/templates/:id — fetch single Qesto template (public, no auth)
  // Must be registered after /mine to avoid matching "mine" as a template id.
  app.get('/:id', async (c) => {
    const id = c.req.param('id')
    const tmpl = SEED_TEMPLATES.find((t) => t.id === id)

    if (!tmpl) {
      return errorResponse(c, 404, 'not_found', 'Template not found')
    }

    return c.json({
      ok: true,
      data: { template: tmpl },
      trace_id: c.get('trace_id'),
    })
  })

  parent.route('/api/templates', app)
}
