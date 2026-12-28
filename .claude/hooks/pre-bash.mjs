#!/usr/bin/env node
/**
 * PreToolUse(Bash): blocks destructive commands before they run.
 *
 * A guardrail against mistakes, not a sandbox: it parses the command text, so variables,
 * scripts and unusual shell constructs are not analysed.
 */
import { execFileSync } from 'node:child_process'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, relative, resolve } from 'node:path'
import { PROJECT_DIR, addContext, block, readInput, repoPath } from './lib.mjs'

const PROTECTED_DIRS = ['src', 'functions', 'worker', 'tests', '.claude', '.git']
const DISPOSABLE_DIRS = ['.claude/metrics', '.claude/worktrees']
const DEFAULT_BRANCHES = new Set(['main', 'master'])

// ── Shell parsing ───────────────────────────────────────────────────────────

/** Drop heredoc bodies: they are data, not commands. */
function stripHeredocs(text) {
  const out = []
  let end = null
  for (const line of text.split('\n')) {
    if (end) {
      if (line.trim() === end) end = null
      continue
    }
    out.push(line)
    const start = line.match(/(?<!<)<<-?\s*(['"]?)([A-Za-z_]\w*)\1/)
    if (start) end = start[2]
  }
  return out.join('\n')
}

/** Split into simple commands, each a list of unquoted words. */
function parseCommands(text) {
  const commands = []
  let words = []
  let word = null
  const endWord = () => {
    if (word !== null) words.push(word)
    word = null
  }
  const endCommand = () => {
    endWord()
    if (words.length) commands.push(words)
    words = []
  }
  const src = stripHeredocs(text)
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]
    if (ch === "'") {
      const close = src.indexOf("'", i + 1)
      const stop = close === -1 ? src.length : close
      word = (word ?? '') + src.slice(i + 1, stop)
      i = stop
    } else if (ch === '"') {
      word ??= ''
      for (i++; i < src.length && src[i] !== '"'; i++) {
        if (src[i] === '\\' && i + 1 < src.length) i++
        word += src[i]
      }
    } else if (ch === '\\') {
      i++
      if (src[i] !== '\n') word = (word ?? '') + (src[i] ?? '')
    } else if (ch === '#' && word === null) {
      while (i + 1 < src.length && src[i + 1] !== '\n') i++
    } else if (ch === '&' && (src[i - 1] === '>' || src[i + 1] === '>')) {
      word = (word ?? '') + ch // redirection such as 2>&1 or &>file
    } else if (';&|\n()`'.includes(ch)) {
      endCommand()
    } else if (/\s/.test(ch)) {
      endWord()
    } else {
      word = (word ?? '') + ch
    }
  }
  endCommand()
  return commands
}

const PREFIX = new Set(['sudo', 'env', 'command', 'exec', 'nohup', 'time', 'then', 'do', 'else', 'if', 'elif', 'while', 'until', '!', '{'])

/** Remove leading keywords, wrappers and VAR=value assignments. */
function unwrap(words) {
  let i = 0
  while (i < words.length && (PREFIX.has(words[i]) || /^\w+=/.test(words[i]))) i++
  return words.slice(i)
}

const hasShort = (args, letter) => args.some((a) => /^-[A-Za-z]+$/.test(a) && a.includes(letter))

// ── Rules ───────────────────────────────────────────────────────────────────

function currentBranch(cwd) {
  try {
    return execFileSync('git', ['symbolic-ref', '--short', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim()
  } catch {
    return ''
  }
}

function checkPush(args, cwd) {
  const refs = args.filter((a) => !a.startsWith('-')).slice(1)
  const forced = args.includes('--force') || hasShort(args, 'f') || refs.some((r) => r.startsWith('+'))
  if (forced) {
    block('plain force-push is not allowed. On your own branch, use `git push --force-with-lease origin <branch>`.')
  }
  if (!args.some((a) => a.startsWith('--force-with-lease'))) return
  const targets = refs.length ? refs.map((r) => r.split(':').pop()) : ['HEAD']
  const names = targets.map((t) => (t === 'HEAD' ? currentBranch(cwd) : t.replace(/^refs\/heads\//, '')))
  if (names.some((n) => DEFAULT_BRANCHES.has(n))) block('force-pushing to main/master is not allowed.')
}

function findSkippedTests() {
  const dir = join(PROJECT_DIR, 'tests')
  if (!existsSync(dir)) return []
  return readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.(test|spec)\.tsx?$/.test(f))
    .flatMap((f) =>
      readFileSync(join(dir, f), 'utf8')
        .split('\n')
        .flatMap((line, i) =>
          /^\s*(it|test|describe)\.skip\(/.test(line) && !/github\.com\/\S+\/issues\/\d+/.test(line)
            ? [`tests/${f}:${i + 1}`]
            : [],
        ),
    )
}

function checkGit(words, cwd) {
  let i = 1
  while (i < words.length && words[i].startsWith('-')) i += ['-C', '-c'].includes(words[i]) ? 2 : 1
  const sub = words[i]
  const args = words.slice(i + 1)

  if (['commit', 'push', 'rebase', 'merge'].includes(sub) && args.includes('--no-verify')) {
    block('do not skip git hooks. Fix the underlying issue instead.')
  }
  if (sub === 'push') checkPush(args, cwd)
  if (sub === 'reset' && args.includes('--hard')) {
    block('a hard reset discards uncommitted work. Use `git stash`, `git restore <file>` or `git revert <commit>`.')
  }
  if (sub === 'clean') {
    const dryRun = args.includes('--dry-run') || hasShort(args, 'n')
    if (!dryRun && (args.includes('--force') || hasShort(args, 'f'))) {
      block('this permanently deletes untracked files. Preview with `git clean -n` and ask the user.')
    }
  }
  if (sub === 'commit') {
    const skipped = findSkippedTests()
    if (skipped.length) {
      block(`skipped tests must be fixed, or link a GitHub issue on the same line:\n  ${skipped.slice(0, 10).join('\n  ')}`)
    }
  }
}

function checkRm(words, cwd) {
  const args = words.slice(1)
  if (!(args.includes('--recursive') || hasShort(args, 'r') || hasShort(args, 'R'))) return
  for (const target of args.filter((a) => !a.startsWith('-'))) {
    if (target.includes('$')) continue // unknown at this point
    // For a glob, judge the folder it expands in.
    const base = target.replace(/^~(?=\/|$)/, homedir()).replace(/[^/]*[*?[{].*$/, '')
    const abs = resolve(cwd, base || '.')
    const containsProject = !relative(abs, PROJECT_DIR).startsWith('..')
    const rel = repoPath(abs)
    const inside = (dirs) => rel !== null && dirs.some((d) => rel === d || rel.startsWith(`${d}/`))
    if (containsProject || (inside(PROTECTED_DIRS) && !inside(DISPOSABLE_DIRS))) {
      block(`recursive delete of a protected path: ${target}. Delete specific files, or use \`git rm\`.`)
    }
  }
}

function checkWrangler(args, notes) {
  const secretPut = args.indexOf('put') > 0 && args[args.indexOf('put') - 1] === 'secret'
  if (secretPut && args.some((a) => !a.startsWith('-') && a.includes('='))) {
    block('do not pass secret values inline. Pipe the value: `echo "$VALUE" | wrangler pages secret put KEY`.')
  }
  if (args[0] === 'd1' && args[1] === 'execute' && !args.includes('--local') && /\b(DROP\s+TABLE|TRUNCATE|DELETE\s+FROM)\b/i.test(args.join(' '))) {
    block('destructive statement on a remote D1 database. Ask the user to run it.')
  }
  if (args[0] === 'pages' && args[1] === 'deploy') notes.push('Check that dist/ is current (`npm run build`) before this deploy.')
}

function check(text, startCwd, notes) {
  let cwd = startCwd
  for (const raw of parseCommands(text)) {
    const words = unwrap(raw)
    const name = words[0]?.split('/').pop()
    if (name === 'cd' && words[1] && !words[1].includes('$')) cwd = resolve(cwd, words[1])
    else if (name === 'git') checkGit(words, cwd)
    else if (name === 'rm') checkRm(words, cwd)
    else if (['bash', 'sh', 'zsh'].includes(name)) {
      const flag = words.findIndex((w) => /^-[a-z]*c$/.test(w))
      if (flag > 0 && words[flag + 1]) check(words[flag + 1], cwd, notes)
    } else if (name === 'eval') check(words.slice(1).join(' '), cwd, notes)
    else if (name === 'wrangler') checkWrangler(words.slice(1), notes)
    else if (['npx', 'pnpm', 'yarn'].includes(name) && words.includes('wrangler')) {
      checkWrangler(words.slice(words.indexOf('wrangler') + 1), notes)
    } else if (name === 'npm' && ['install', 'i', 'add'].includes(words[1]) && words.slice(2).some((w) => !w.startsWith('-'))) {
      notes.push('New dependency: code under functions/ and worker/ runs on Cloudflare Workers, so check it does not need Node-only APIs.')
    }
  }
}

const input = readInput()
const command = input.tool_input?.command ?? ''
const notes = []

if (/(ANTHROPIC_API_KEY|OPENAI_API_KEY|RESEND_API_KEY|STRIPE_SECRET\w*)\s*=\s*["']?(sk-|sk_live_|sk_test_|re_)[\w-]{16,}/.test(command)) {
  block('secret value in the command. Use `wrangler pages secret put` with the value piped in.')
}
check(command, resolve(input.cwd || PROJECT_DIR), notes)
addContext('PreToolUse', notes)
