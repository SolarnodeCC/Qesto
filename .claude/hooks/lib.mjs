/**
 * Shared helpers for the Claude Code hooks in this folder.
 *
 * Claude Code sends hook input as JSON on stdin. Exit code 2 blocks the action and shows
 * stderr to Claude; any other non-zero code is reported but does NOT block.
 * Text on stderr with exit 0 never reaches Claude: use addContext() for reminders.
 */
import { readFileSync } from 'node:fs'
import { isAbsolute, relative, resolve } from 'node:path'

export const PROJECT_DIR = resolve(process.env.CLAUDE_PROJECT_DIR || process.cwd())

export function readInput() {
  return JSON.parse(readFileSync(0, 'utf8'))
}

export function block(message) {
  process.stderr.write(`BLOCKED: ${message}\n`)
  process.exit(2)
}

/** Allow the action and give Claude extra context. */
export function addContext(hookEventName, notes) {
  if (notes.length === 0) return
  process.stdout.write(
    JSON.stringify({ hookSpecificOutput: { hookEventName, additionalContext: notes.join('\n') } }),
  )
}

/** Repo-relative path with forward slashes, or null when outside the project. */
export function repoPath(filePath, cwd = PROJECT_DIR) {
  const rel = relative(PROJECT_DIR, resolve(cwd, filePath)).replace(/\\/g, '/')
  return rel.startsWith('..') || isAbsolute(rel) ? null : rel
}
