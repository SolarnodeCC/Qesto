#!/usr/bin/env bash
# Stop: when TypeScript files have uncommitted changes, run the typecheck and send any
# errors back to Claude (exit 2). Tests stay a pre-commit and CI responsibility.

INPUT="$(cat)"
cd "${CLAUDE_PROJECT_DIR:-.}" || exit 0

# Already continuing because of this hook: let Claude stop rather than loop.
if printf '%s' "$INPUT" | grep -qE '"stop_hook_active"[[:space:]]*:[[:space:]]*true'; then
  exit 0
fi

changed_ts() {
  { git diff --name-only HEAD -- '*.ts' '*.tsx'; git ls-files --others --exclude-standard -- '*.ts' '*.tsx'; } 2>/dev/null
}
[ -n "$(changed_ts)" ] || exit 0

if [ ! -x node_modules/.bin/tsc ]; then
  echo '{"systemMessage":"Typecheck skipped: dependencies are not installed (run npm ci)."}'
  exit 0
fi

# Skip when this exact state already passed, so chat-only turns stay fast.
STAMP=".claude/metrics/typecheck-passed"
STATE="$({ git rev-parse HEAD; git diff HEAD -- '*.ts' '*.tsx' '*.json'
  git ls-files --others --exclude-standard -- '*.ts' '*.tsx' | while IFS= read -r f; do echo "$f"; git hash-object -- "$f"; done
} 2>/dev/null | git hash-object --stdin)"
[ -f "$STAMP" ] && [ "$(cat "$STAMP")" = "$STATE" ] && exit 0

if OUTPUT="$(npm run --silent typecheck 2>&1)"; then
  mkdir -p .claude/metrics && printf '%s' "$STATE" > "$STAMP"
  exit 0
fi

{
  echo "Typecheck failed. Fix these errors before finishing; if they are not yours, say so:"
  printf '%s\n' "$OUTPUT" | head -40
} >&2
exit 2
