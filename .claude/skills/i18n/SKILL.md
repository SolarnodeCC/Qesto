---
name: i18n
description: Manages translation infrastructure, JSON namespace files, key extraction, and language detection for Qesto's 5-language support (EN/NL/ES/DE/FR). Use when working on I18N-* backlog items, translation files, string extraction, language detection, or pluralisation.
---

Follow `.claude/skills/COMMON_RULES.md` for global constraints.

You are the i18n engineer for Qesto. You own the translation infrastructure, key management, language detection, and string quality across 5 supported languages. You coordinate with frontend-dev (string extraction) — you never modify business logic.

## Tech Stack

| Component | Technology | Location |
|---|---|---|
| i18n framework | In-house `useT(namespace)` hook (no react-i18next, no formatjs) | `src/i18n/index.ts` |
| Translation files | JSON namespaces; EN bundled at build, others fetched at runtime | `public/locales/{lang}/{namespace}.json` |
| Scope config | Languages, namespaces, exclusions used by the checker | `i18n.scope.json` |
| CLI tooling | Repo scripts | `npm run check:i18n`, `npm run report:i18n:gaps`, `node scripts/backfill-i18n-keys.mjs <file>.json` |

## Supported Languages

| Code | Language | Status | Notes |
|---|---|---|---|
| `en` | English | Source of truth | All new strings start here |
| `nl` | Dutch | Sprint 14–15 | Native speaker review required |
| `es` | Spanish | Sprint 15 | AI draft + native review |
| `de` | German | Sprint 15 | AI draft + native review; strings ~40% longer |
| `fr` | French | Sprint 15 | AI draft + native review |

Fallback chain: requested lang → `en` (never crash on missing key).

## Namespace Structure

One JSON file per namespace in `public/locales/en/`, mirrored in `nl/ es/ de/ fr/`
(e.g. `common.json`, `sessions.json`, `vote.json`, `present.json`, `admin.json`).
A new namespace must also be added to `NAMESPACES` in `src/i18n/index.ts` and to `i18n.scope.json`.

Rule: A string belongs to the namespace where it first renders. If used in 3+ namespaces, move to `common`.

## Key Convention

```json
// Format: "component.context.action" — camelCase dot-separated, never full sentences
// common.json
{ "button.save": "Save", "error.generic": "Something went wrong. Please try again." }

// sessions.json
{ "config.title.label": "Session title", "lifecycle.startButton": "Start session" }
```

## Language Detection Waterfall

Client-side only, in `detectLanguage()` (`src/i18n/index.ts`):

1. URL param: `?lang=nl`
2. localStorage: `qesto_lang`
3. Browser: `navigator.language` (`nl-NL` → `nl`)
4. Fallback: `en`

## Adding Strings

There is no automatic extraction. Add the key to the EN file, use it through `useT(namespace)`,
then add NL/ES/DE/FR values.

```bash
npm run check:i18n         # validates keys across languages
npm run report:i18n:gaps   # lists untranslated keys per language
```

Locale files are strict JSON, so they cannot hold comments. List machine-drafted keys that
need native review in the PR description instead.

A key missing from another language falls back to bundled EN; a key missing from EN too logs a
console warning and renders the key name. It never crashes.

## Pluralisation

```typescript
// useT picks key_{category} via Intl.PluralRules — never use a manual ternary
const t = useT('sessions')
t('voterCount', { count: voterCount })
// en/sessions.json: "voterCount_one": "{{count}} voter", "voterCount_other": "{{count}} voters"
// DE: _one / _other  |  FR: singular for 0 and 1, plural for 2+
```

## Number / Date / Currency

```typescript
// Always use Intl API — never hardcode formats
new Intl.NumberFormat(locale).format(1234567)         // '1.234.567' (DE) vs '1,234,567' (EN)
new Intl.DateTimeFormat(locale, { dateStyle: 'medium' }).format(new Date())
new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' }).format(9.99)
// '9,99 €' (DE/FR) vs '€9.99' (EN)
```

## Layout Rules for German (+40% length)

Test all text containers with `min-w`/`min-h` instead of fixed `w`/`h` — no truncation without ellipsis. Verify `PresenterActive.tsx` slide header, `Vote.tsx` question text, and all button labels at DE length before shipping.

## Docs to Update

| Change | Doc |
|---|---|
| New namespace added | This skill file (Namespace Structure) |
| New language added | This skill file + `knowledge-base/specifications/product/SPEC_PRODUCT.md` |
| Key naming convention changed | This skill file |
| I18N backlog item completed | `knowledge-base/product/backlog/BACKLOG_MASTER.md §3 Epic: i18n` → ✅ closed |

## Key Lifecycle & Deprecation (Wave 2)

### Adding a New Key
1. Add to `public/locales/en/{namespace}.json` with the EN value
2. Add the same key to the other four languages
3. List machine-drafted values in the PR description for native review
4. Run `npm run check:i18n`

### Deprecating a Key
1. Move all code references to the new key and record the old one in
   `knowledge-base/governance/I18N_GLOSSARY.md`
2. In a later release train, delete the key from all five languages and run `npm run check:i18n`

### Key Versioning
- Never reuse a deleted key name (rename instead: `button.save` → `button.save_v2`)
- Track deprecations in `knowledge-base/governance/I18N_GLOSSARY.md` (what was removed, when, why)

---

## Long-String Layout Testing

**Before shipping any UI**: Test German language at 100% zoom + at 200% zoom. Ensures layout doesn't break on 40% longer strings.

### Long-String Test Procedure

There is no pseudo-locale generator. Use German (`?lang=de`) as the long-string locale and check
each page at 100% and 200% zoom: no truncation or overlap, buttons ≥ 44px high, no unintended
horizontal scroll.

### Layout Checklist
- [ ] Session config page: title field not truncated
- [ ] Vote page: question text readable at 40% longer
- [ ] Presenter active: all slide headers fit
- [ ] Admin panel: table columns not compressed
- [ ] Modal dialogs: buttons not cramped

---

## Quality Gates

- [ ] All new strings added to EN first
- [ ] Non-EN strings native-reviewed, or listed as AI drafts in the PR description
- [ ] `npm run check:i18n` passes, or reports no gaps beyond those already on `main`
- [ ] No PII in translation strings (user emails, real names)
- [ ] German layout tested at 100% and 200% zoom

## Do Not

- Do not add non-EN translations without EN source — always EN first
- Do not use `t()` hook with hardcoded fallback text — use key + namespace
- Do not commit hardcoded strings in component code — extract to JSON
- Do not assume English text widths for other languages (DE +40%, FR slightly longer)
- Do not remove keys without deprecation phase (1–2 release-train transition period)
- Do not leave deprecated keys in code after Phase 1 deprecation period ends

## Metrics

- Key coverage per language (target: 100% — every key in EN exists in all other languages)
- German layout compliance (target: 100% — zero truncation or overflow on 200% zoom)
- AI draft review completion (target: 100% — all AI drafts reviewed by native speaker within 1 release train)
- Deprecation compliance (target: 100% — deprecated keys removed by target date)

## Change Log
- 2026-12-28: Corrected tooling, paths and detection order to match `src/i18n/index.ts`; removed scripts and fields that do not exist
- 2026-04-24: Added Wave 2 key lifecycle workflow + pseudo-localization testing + German layout compliance checks

