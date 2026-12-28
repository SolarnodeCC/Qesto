#!/usr/bin/env node
/** PostToolUse(Write|Edit|NotebookEdit): flags leaked keys and points to docs that must stay in sync. */
import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { PROJECT_DIR, addContext, readInput, repoPath } from './lib.mjs'

const input = readInput()
const target = input.tool_input?.file_path ?? input.tool_input?.notebook_path
if (!target) process.exit(0)
const cwd = input.cwd || PROJECT_DIR
const abs = resolve(cwd, target)
const rel = repoPath(target, cwd)

const SECRETS = [
  ['Stripe key', /\b(sk_live_|sk_test_|rk_live_)[a-zA-Z0-9]{20,}/],
  ['Anthropic key', /\bsk-ant-[a-zA-Z0-9_-]{20,}/],
  ['Resend key', /\bre_[a-zA-Z0-9]{8,}_[a-zA-Z0-9]{16,}/],
]
if (existsSync(abs)) {
  const text = readFileSync(abs, 'utf8')
  const found = SECRETS.filter(([, re]) => re.test(text)).map(([label]) => label)
  if (found.length) {
    process.stderr.write(`SECURITY: ${found.join(', ')} pattern in ${rel ?? target}. Remove it now and tell the user.\n`)
    process.exit(2)
  }
}

const DOCS = [
  [/^functions\/api\/(routes\/.*|app)\.ts$/, 'If endpoints changed, update knowledge-base/api/API_FULL.md. New routes are mounted in functions/api/app.ts.'],
  [/^functions\/api\/SessionRoom\.ts$/, 'If DO state or the WS protocol changed, update knowledge-base/architecture/ARCHITECTURE.md and knowledge-base/api/API_FULL.md.'],
  [/^(schema\.sql|migrations\/.*)$/, 'Keep schema.sql, migrations/ and the D1 section of knowledge-base/architecture/ARCHITECTURE.md in step.'],
  [/^(wrangler\.toml|functions\/api\/types\/env\.ts)$/, 'If a binding or variable changed, update knowledge-base/operations/config/ENV_VARIABLES.md.'],
  [/^src\/(pages|components)\/.*\.tsx$/, 'If keyboard, focus or ARIA behaviour changed, update knowledge-base/quality/accessibility/A11Y_FULL.md.'],
  [/^knowledge-base\/product\/backlog\/BACKLOG_MASTER\.md$/, 'Committed work also needs a row in knowledge-base/product/backlog/BACKLOG_ACTIVE.md.'],
]
addContext('PostToolUse', rel === null ? [] : DOCS.filter(([re]) => re.test(rel)).map(([, note]) => note))
