#!/usr/bin/env node
/**
 * check-claude-config.mjs
 * CI gate for the Claude Code prompt-asset layer under `.claude/`.
 *
 * Qesto's config advantage is convention quality (per-agent version/owner,
 * single-source COMMON_RULES, OWNERS.md ownership matrix, HANDOFFS edges).
 * Conventions with no enforcement drift silently — this gate turns each
 * convention into a red build instead of slow decay.
 *
 * Checks (all must pass; exit 1 on any violation):
 *  1. Every agent has frontmatter: name, model (opus|sonnet|haiku), version, owner.
 *  2. Every agent body references COMMON_RULES.md (the single safety baseline).
 *  3. OWNERS.md ↔ filesystem are in sync, both directions, for agents and skills.
 *  4. Every repo path and `npm run` script cited in `.claude/` or CLAUDE.md exists.
 *  5. COMMON_RULES.md and HANDOFFS.md carry VERSION + OWNER headers; OWNERS.md
 *     carries a "_Last reviewed_" date.
 *  6. COMMON_RULES.md still contains the prompt-injection defense baseline
 *     (it must not be silently deleted — agents inherit it by reference).
 *  7. Skills use the layout Claude Code loads: `skills/<name>/SKILL.md`, `name` equal to
 *     the folder, a description, at most 500 lines. Flat skill files are silently ignored
 *     by Claude Code, so they are an error here.
 *  8. Agent `skills:` entries resolve to a skill folder.
 *  9. Hook commands in settings.json point to existing files, and no hook relies on
 *     CLAUDE_TOOL_INPUT_* variables (hook input arrives as JSON on stdin).
 *
 * No external deps; ESM (package.json "type": "module").
 */
import { readdirSync, readFileSync, existsSync } from 'node:fs'
import { resolve, dirname, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const CLAUDE = resolve(ROOT, '.claude')
const AGENTS_DIR = resolve(CLAUDE, 'agents')
const SKILLS_DIR = resolve(CLAUDE, 'skills')

const VALID_MODELS = new Set(['opus', 'sonnet', 'haiku'])
// Shared reference files that live next to the skill folders but are not skills.
const REFERENCE_FILES = ['COMMON_RULES.md', 'HANDOFFS.md', 'OWNERS.md']
const MAX_SKILL_LINES = 500
// Documents that skills are told to create, so they may not exist yet.
const OUTPUT_PATHS = [
  'knowledge-base/ai-context/research/AI_ADVISORY_LOG.md',
  'knowledge-base/marketing/CONTENT_ROADMAP.md',
  'knowledge-base/product/releases/RELEASES.md',
  'knowledge-base/product/sales/DISCOVERY_SCRIPTS.md',
  'knowledge-base/product/sales/SALES_PLAYBOOK.md',
  'knowledge-base/product/strategy/PRICING_SPEC.md',
]

const errors = []
const err = (file, msg) => errors.push(`${file}: ${msg}`)

const md = (dir) => readdirSync(dir).filter((f) => f.endsWith('.md'))
// Normalize CRLF → LF so frontmatter/line parsing is OS-independent.
const read = (p) => readFileSync(p, 'utf8').replace(/\r\n/g, '\n')

function frontmatter(text) {
  const m = text.match(/^---\n([\s\S]*?)\n---/)
  if (!m) return null
  const fm = {}
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^([a-zA-Z_]+):\s*(.*)$/)
    if (kv) fm[kv[1]] = kv[2].replace(/^["']|["']$/g, '').trim()
  }
  return fm
}

// ── Parse OWNERS.md sections ──────────────────────────────────────────────
function parseOwners(text) {
  const sections = {}
  let current = null
  for (const line of text.split('\n')) {
    const h = line.match(/^##\s+(\w[\w\s/]*)/)
    if (h) { current = h[1].trim().toLowerCase(); sections[current] = new Set(); continue }
    const item = line.match(/^-\s+([\w.-]+)\s+—/)
    if (item && current) sections[current].add(item[1])
  }
  return sections
}

// ── 1 + 2: agent frontmatter + COMMON_RULES reference ─────────────────────
const agentFiles = md(AGENTS_DIR)
for (const f of agentFiles) {
  const text = read(resolve(AGENTS_DIR, f))
  const fm = frontmatter(text)
  if (!fm) { err(f, 'missing or malformed YAML frontmatter'); continue }
  if (!fm.name) err(f, 'frontmatter missing `name`')
  if (!fm.version) err(f, 'frontmatter missing `version`')
  if (!fm.owner) err(f, 'frontmatter missing `owner`')
  if (!fm.model) err(f, 'frontmatter missing `model`')
  else if (!VALID_MODELS.has(fm.model)) err(f, `invalid model "${fm.model}" (expected opus|sonnet|haiku)`)
  if (!text.includes('COMMON_RULES.md')) err(f, 'body does not reference COMMON_RULES.md (safety baseline)')
}

// ── 7: skill layout ───────────────────────────────────────────────────────
const skillEntries = readdirSync(SKILLS_DIR, { withFileTypes: true })
const skillNames = new Set(skillEntries.filter((e) => e.isDirectory()).map((e) => e.name))
for (const e of skillEntries) {
  if (e.isFile() && e.name.endsWith('.md') && !REFERENCE_FILES.includes(e.name)) {
    err(`skills/${e.name}`, `flat skill files are not loaded; move it to skills/${e.name.replace(/\.md$/, '')}/SKILL.md`)
  }
}
for (const name of skillNames) {
  const file = `skills/${name}/SKILL.md`
  const path = resolve(CLAUDE, file)
  if (!existsSync(path)) { err(file, 'missing'); continue }
  const text = read(path)
  const fm = frontmatter(text)
  if (!fm) { err(file, 'missing or malformed YAML frontmatter'); continue }
  if (fm.name !== name) err(file, `frontmatter name "${fm.name}" must equal the folder name`)
  if (!fm.description) err(file, 'frontmatter missing `description`')
  const lines = text.trimEnd().split('\n').length
  if (lines > MAX_SKILL_LINES) err(file, `${lines} lines (max ${MAX_SKILL_LINES}); move detail to references/`)
}

// ── 8: agent `skills:` resolve ────────────────────────────────────────────
for (const f of agentFiles) {
  const list = read(resolve(AGENTS_DIR, f)).match(/^skills:\n((?:\s+-\s+.*\n)+)/m)
  for (const m of list?.[1].matchAll(/-\s+(\S+)/g) ?? []) {
    if (!skillNames.has(m[1])) err(f, `preloads unknown skill "${m[1]}"`)
  }
}

// ── 4: cited paths and npm scripts exist ──────────────────────────────────
const SKIP_DIRS = new Set(['metrics', 'worktrees'])
const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (e.isDirectory()) return SKIP_DIRS.has(e.name) ? [] : walk(resolve(dir, e.name))
    return [resolve(dir, e.name)]
  })
const PATH_RE = /(?<![\w./{}-])((?:\.claude|docs|functions|knowledge-base|migrations|ops|scripts|src|tests|worker)\/[\w./-]+\.(?:css|json|md|mjs|sh|sql|tsx?|txt))(?![\w*{<])/g
const npmScripts = JSON.parse(read(resolve(ROOT, 'package.json'))).scripts
const citing = [resolve(ROOT, 'CLAUDE.md'), ...walk(CLAUDE).filter((f) => f.endsWith('.md'))]
for (const file of citing) {
  const name = relative(ROOT, file)
  const text = read(file)
  for (const [, cited] of text.matchAll(PATH_RE)) {
    const generated = cited.startsWith('.claude/metrics/') || cited === '.claude/settings.local.json'
    if (!generated && !OUTPUT_PATHS.includes(cited) && !existsSync(resolve(ROOT, cited))) err(name, `cites missing path ${cited}`)
  }
  for (const [, script] of text.matchAll(/npm run ([\w:-]+)/g)) {
    if (!(script in npmScripts)) err(name, `cites missing npm script "${script}"`)
  }
}

// ── 9: hooks are wired up correctly ───────────────────────────────────────
const settings = read(resolve(CLAUDE, 'settings.json'))
for (const [, hook] of settings.matchAll(/\.claude\/(hooks\/[\w.-]+)/g)) {
  if (!existsSync(resolve(CLAUDE, hook))) err('settings.json', `hook file missing: ${hook}`)
}
for (const file of [resolve(CLAUDE, 'settings.json'), ...walk(resolve(CLAUDE, 'hooks'))]) {
  if (read(file).includes('CLAUDE_TOOL_INPUT_')) {
    err(relative(ROOT, file), 'uses CLAUDE_TOOL_INPUT_*, which Claude Code does not set; read JSON from stdin')
  }
}

// ── 3 + 5 + 6: OWNERS.md sync + policy headers + defense baseline ─────────
const ownersPath = resolve(SKILLS_DIR, 'OWNERS.md')
if (!existsSync(ownersPath)) {
  err('OWNERS.md', 'missing')
} else {
  const ownersText = read(ownersPath)
  if (!/_Last reviewed_/.test(ownersText)) err('OWNERS.md', 'missing "_Last reviewed_" date')
  const sec = parseOwners(ownersText)
  const listedAgents = sec['agents'] ?? new Set()
  const listedSkills = sec['skills'] ?? new Set()

  for (const f of agentFiles) if (!listedAgents.has(f)) err('OWNERS.md', `agent not listed: ${f}`)
  for (const f of listedAgents) if (!existsSync(resolve(AGENTS_DIR, f))) err('OWNERS.md', `lists non-existent agent: ${f}`)

  const expected = new Set([...skillNames, ...REFERENCE_FILES.filter((f) => f !== 'OWNERS.md')])
  for (const s of expected) if (!listedSkills.has(s)) err('OWNERS.md', `skill not listed: ${s}`)
  for (const s of listedSkills) if (!expected.has(s)) err('OWNERS.md', `lists non-existent skill: ${s}`)
}

const requireHeaders = (file) => {
  const p = resolve(SKILLS_DIR, file)
  if (!existsSync(p)) return err(file, 'missing')
  const t = read(p)
  if (!/VERSION:\s*v?\d+\.\d+\.\d+/i.test(t)) err(file, 'missing "VERSION: vX.Y.Z" header')
  if (!/OWNER:\s*\S+/i.test(t)) err(file, 'missing "OWNER:" header')
}
requireHeaders('COMMON_RULES.md')
requireHeaders('HANDOFFS.md')

const commonPath = resolve(SKILLS_DIR, 'COMMON_RULES.md')
if (existsSync(commonPath)) {
  const t = read(commonPath)
  if (!/prompt[- ]injection/i.test(t) || !/untrusted/i.test(t)) {
    err('COMMON_RULES.md', 'prompt-injection / untrusted-content defense baseline is missing')
  }
}

// ── Report ────────────────────────────────────────────────────────────────
if (errors.length) {
  console.error(`\n✗ check:claude-config — ${errors.length} violation(s):\n`)
  for (const e of errors) console.error(`  • ${e}`)
  console.error('\nFix the above so the .claude/ prompt-asset conventions stay enforced.\n')
  process.exit(1)
}
console.log(`✓ check:claude-config — ${agentFiles.length} agents, ${skillNames.size} skills: conventions enforced.`)
