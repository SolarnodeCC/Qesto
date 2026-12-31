# Qesto Python SDK (`qesto-sdk`)

Minimal Python client for **Public API v1** (`requires-python >= 3.10`).

## Install

```bash
pip install -e .
```

## Security

- Keep API keys in a secret manager / environment — never in source.
- Prefer scoped developer-portal keys; rotate on leak.
- Contract truth: [`contracts/`](../../contracts/).

## Related

- JS SDK: [`../sdk-js/README.md`](../sdk-js/README.md)
- API docs: [`PUBLIC_API_V1.md`](../../knowledge-base/api/PUBLIC_API_V1.md)
- Browser embed widget (not this SDK): ADR-0050 · `functions/api/routes/embed*.ts`
