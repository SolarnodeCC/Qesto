# Qesto — Claude Code Configuration (`.claude/`)

A small, owned, versioned set of agents, skills, rules and hooks. `npm run check:claude-config`
enforces the conventions in CI. Project-wide context is in [`CLAUDE.md`](../CLAUDE.md).

## Layout

| Path | What |
|---|---|
| `skills/<name>/SKILL.md` | Role knowledge, loaded on `/name` or when relevant. Long detail goes in `references/`. |
| `skills/{COMMON_RULES,HANDOFFS,OWNERS}.md` | Shared reference files, not skills: global invariants, cross-role handoffs, ownership. |
| `agents/*.md` | Sub-agents. Each preloads its matching skill with `skills:`. |
| `rules/*.md` | Rules that load only when Claude touches files matching their `paths:`. |
| `hooks/` | Guards and automation, wired up in `settings.json`. |
| `schemas/*.json` | Structured-output schemas (ADR, API contract, story). |
| `settings.json` | Shared hooks and permissions. `settings.local.json` is per developer (gitignored). |

Only `skills/<name>/SKILL.md` loads as a skill. A flat `skills/<name>.md` is ignored by Claude Code.

## Skills

| Command | Covers |
|---|---|
| `/ai-engineer` | Workers-AI craft: prompts, RAG/retrieval quality, evals, AI guardrails |
| `/ai-strategy` | AI feature advisory, maturity scoring, 4-week action plans |
| `/analytics` | AE queries, conversion funnel, platform metrics |
| `/architect` | system design, data model, ADRs |
| `/backend-dev` | functions/api/, KV, D1, DO, integrations |
| `/devops` | deployment, wrangler, CF infra, secrets, monitoring |
| `/e2e-tester` | Playwright E2E, k6 load, DO stress, axe a11y |
| `/frontend-dev` | src/, React, Tailwind, WebSocket UI |
| `/i18n` | translations, key extraction, EN/NL/ES/DE/FR |
| `/investigate` | DO/WebSocket root-cause analysis, 5-step debug protocol |
| `/knowledge` | KB integrity, requirement traceability, KB→Vectorize lifecycle, kb_search |
| `/market-research` | competitors, ICP/competitor source of truth, pulse |
| `/marketing` | top-of-funnel: CRO, copy, lifecycle email, SEO, content |
| `/product-owner` | stories, backlog, AC |
| `/release-notes` | customer-facing release notes at train closeout |
| `/review` | code review gates, correctness, security, mobile/a11y |
| `/sales` | deal cycle: discovery, MEDDICC, demos, objections, proposals |
| `/security` | OWASP Top 10, STRIDE, GDPR, Stripe, SAML audits |
| `/seo-audit` | claude-seo orchestrator: /seo audit, parallel specialists, SEO Health Score — Cursor + Cloud Agents |
| `/seo-reviewer` | organic-visibility audit: crawl/index, technical/on-page SEO, intent, internal links, E-E-A-T |
| `/tester` | Vitest, coverage, CI |

## Model tiers

Agent `model:` frontmatter is the source of truth. Main-agent dispatch should match work complexity to model.

| Tier | Model | Agents | Work types |
|---|---|---|---|
| High | **opus** | `qesto-architect`, `qesto-backend`, `qesto-security`, `qesto-ai-strategy`, `qesto-ai-engineer`, `qesto-market-research` | System design, ADRs, schema migrations, Durable Object / WebSocket protocol, auth flows, OWASP/STRIDE audits, abuse-surface review, prompt/RAG/eval quality, deep competitive synthesis |
| Medium | **sonnet** | `qesto-frontend`, `qesto-devops`, `qesto-analytics`, `qesto-sales`, `qesto-knowledge`, `qesto-seo-reviewer`, `qesto-seo-audit`, `qesto-seo-technical`, `qesto-seo-content`, `qesto-seo-schema`, `qesto-seo-sitemap`, `qesto-seo-geo`, `qesto-seo-competitor-pages` | React + Tailwind components, client WebSocket state, `wrangler.toml` env matrix, CI workflows, Analytics Engine queries, deal qualification + objection strategy, KB integrity + requirement traceability, organic-visibility / technical-SEO audits, claude-seo parallel dispatch |
| Low | **haiku** | `qesto-tester`, `qesto-e2e-tester`, `qesto-product-owner`, `qesto-i18n`, `qesto-marketing` | Vitest scaffolding, Playwright E2E/load/stress/a11y specs, user stories, AC, key extraction, translation stubs, release notes, marketing copy |

When the main agent needs a model not matching any sub-agent, invoke the sub-agent whose tier matches. Prefer Opus for anything touching edge runtime correctness (DO lifecycle, JWT, rate limits, multi-tenant isolation); prefer Haiku for template-heavy mechanical work.

## Hooks

| Hook | Event | Effect |
|---|---|---|
| `pre-bash.mjs` | Before a Bash command | Blocks plain force-push, `--force-with-lease` to main/master, `--no-verify`, hard reset, `git clean -f`, recursive delete of source folders, inline secrets, destructive remote D1 statements, and commits containing skipped tests |
| `pre-edit.mjs` | Before a file edit | Blocks `.env*`, `.dev.vars*` (except `.example`) and `node_modules/` |
| `post-edit.mjs` | After a file edit | Flags key patterns; reminds Claude which docs to update |
| `on-stop.sh` | End of a turn | Runs the typecheck when TypeScript files have uncommitted changes and returns errors to Claude |
| `session-metrics.sh` | End of a session | Appends to `.claude/metrics/sessions.jsonl` (local only; read with `npm run claude:metrics`) |

Writing a hook: input arrives as JSON on **stdin**, only **exit code 2** blocks, and stderr with exit
code 0 never reaches Claude. The guards catch mistakes; they are not a sandbox. Behaviour is
covered by `tests/unit/claude-hooks.test.ts`.

## Adding an agent or skill

1. Create `skills/<name>/SKILL.md` with `name` (same as the folder) and `description`, under 500
   lines; or `agents/<x>-agent.md` with `name`, `description`, `model`, `version`, `owner`, `skills`
   and a `COMMON_RULES.md` reference.
2. List it in `skills/OWNERS.md`.
3. Run `npm run check:claude-config`.
