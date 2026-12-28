---
paths:
  - "src/**/*.tsx"
  - "src/**/*.css"
  - "src/ui/**"
---

# Frontend rules

- **No inline `<svg>` elements** — always import icons from `lucide-react`. Never write raw SVG markup for icons in component files. The only permitted exception is the circular timer arc in `src/pages/Present.tsx` (no Lucide equivalent).
- **Design token conventions (ADR-0071):** cards and panels use `rounded-xl` (24px via `--radius-xl`); buttons use `rounded-lg` (16px via `--radius-lg`). Prefer CSS custom-property tokens (`var(--text-primary)`, `var(--color-border)`, etc.) over hardcoded hex. See [`ADR-0071`](../../knowledge-base/adr/ADR-0071-design-system-v1.md) and [`SPEC_DESIGN_SYSTEM_OVERVIEW`](../../knowledge-base/specifications/domain/SPEC_DESIGN_SYSTEM_OVERVIEW.md).
