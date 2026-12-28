# Prompt Asset Ownership Matrix

_Last reviewed_: 2026-12-28. Edge ownership (handoffs between these roles) lives in
[`HANDOFFS.md`](./HANDOFFS.md). This matrix is enforced by
`scripts/check-claude-config.mjs` (CI) — every agent file and skill folder must be listed here,
and every entry must map to a real file.

## Agents
- ai-engineer-agent.md — AI Engineering Lead
- ai-strategy-agent.md — AI Strategy Lead
- analytics-agent.md — Analytics Lead
- architect-agent.md — Architect
- backend-agent.md — Architect
- cso-agent.md — CSO
- devops-agent.md — DevOps
- e2e-tester-agent.md — QA Lead
- frontend-agent.md — Frontend Lead
- i18n-agent.md — Frontend Lead
- knowledge-agent.md — Knowledge Lead
- market-research-agent.md — Product Owner
- marketing-agent.md — Growth Lead
- po-agent.md — Product Owner
- sales-agent.md — Sales Lead
- seo-audit-agent.md — Growth Lead
- seo-competitor-pages-agent.md — Growth Lead
- seo-content-agent.md — Growth Lead
- seo-geo-agent.md — Growth Lead
- seo-reviewer-agent.md — Growth Lead
- seo-schema-agent.md — Growth Lead
- seo-sitemap-agent.md — Growth Lead
- seo-technical-agent.md — Growth Lead
- tester-agent.md — QA Lead

## Skills

A skill's owner also owns its `references/`.

- COMMON_RULES.md — Architect
- HANDOFFS.md — Architect
- ai-engineer — AI Engineering Lead
- ai-strategy — AI Strategy Lead
- analytics — Analytics Lead
- architect — Architect
- backend-dev — Architect
- security — CSO
- devops — DevOps
- e2e-tester — QA Lead
- frontend-dev — Frontend Lead
- i18n — Frontend Lead
- investigate — QA Lead
- knowledge — Knowledge Lead
- market-research — Product Owner
- marketing — Growth Lead
- product-owner — Product Owner
- release-notes — Product Owner / Growth Lead
- review — QA Lead
- sales — Sales Lead
- seo-audit — Growth Lead
- seo-reviewer — Growth Lead
- tester — QA Lead
