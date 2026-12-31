# `migrations/` — D1 schema migrations

Cloudflare D1 migrations for `qesto_3_db` (see root `wrangler.toml`).

## Apply locally

```bash
npm run e2e:db:local
```

## Conventions

- Ordered `NNNN_name.sql` (+ optional `.meta.toml`)
- Root [`schema.sql`](../schema.sql) is the consolidated **reference**, not the apply path
- Never edit applied production migrations in place — add a forward migration
- Tenant columns (`team_id`, session ownership) are security-sensitive

## Related

- [`db/README.md`](../db/README.md)
- [`DATABASE_GOVERNANCE.md`](../knowledge-base/governance/DATABASE_GOVERNANCE.md)
- `node scripts/check-migration-gaps.mjs`
