// @vitest-environment node
/**
 * Requirement: knowledge-base/ai-context/AGENT_SKILL_GOVERNANCE.md — safety hooks must block.
 *
 * The hooks once read variables Claude Code never sets and exited 1, so they silently
 * allowed everything. These tests send the real stdin payload and assert exit code 2.
 */
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

const HOOKS = resolve(__dirname, '../../.claude/hooks')
// Built at runtime so secret scanners do not flag this file.
const FAKE_KEY = ['sk', 'live', 'a'.repeat(24)].join('_')
let project: string

beforeAll(() => {
  project = mkdtempSync(join(tmpdir(), 'claude-hooks-'))
  mkdirSync(join(project, 'src/pages'), { recursive: true })
  mkdirSync(join(project, 'tests/unit'), { recursive: true })
  spawnSync('git', ['init', '-q', '-b', 'main'], { cwd: project })
})
afterAll(() => rmSync(project, { recursive: true, force: true }))

function run(hook: string, payload: object) {
  const res = spawnSync(hook.endsWith('.sh') ? 'bash' : process.execPath, [join(HOOKS, hook)], {
    input: JSON.stringify({ cwd: project, ...payload }),
    cwd: project,
    encoding: 'utf8',
    env: { ...process.env, CLAUDE_PROJECT_DIR: project },
  })
  return { code: res.status, stdout: res.stdout, stderr: res.stderr }
}
const bash = (command: string) => run('pre-bash.mjs', { tool_name: 'Bash', tool_input: { command } })
const context = (stdout: string): string => (stdout ? JSON.parse(stdout).hookSpecificOutput.additionalContext : '')

describe('pre-bash', () => {
  it.each([
    'git push --force origin main',
    'git push -f',
    'git push -uf origin claude/x',
    'git push origin +claude/x',
    'git push --force-with-lease origin main',
    'git push --force-with-lease origin HEAD:refs/heads/master',
    'git push --force-with-lease',
    'npm test && git push --force origin claude/x',
    'git -C . reset --hard HEAD~1',
    'git commit --no-verify -m x',
    'git clean -fd',
    'rm -rf src',
    'rm -fr src',
    'rm -r -f ./src/pages',
    'rm -rf "src"',
    'rm -rf src/*',
    'rm -rf .',
    'rm -rf .git',
    'cd src && rm -rf pages',
    'bash -c "rm -rf src"',
    'if true; then rm -rf src; fi',
    'wrangler pages secret put KEY=value',
    `export STRIPE_SECRET_KEY=${FAKE_KEY}`,
    'npx wrangler d1 execute qesto_3_db --remote --command "DROP TABLE users"',
  ])('blocks: %s', (command) => {
    const res = bash(command)
    expect(res.code).toBe(2)
    expect(res.stderr).toContain('BLOCKED')
  })

  it.each([
    'git push -u origin claude/my-feature',
    'git push origin fix-foo',
    'git push --force-with-lease origin claude/x',
    'git push --force-with-lease=claude/x origin claude/x',
    'rm -rf dist && npm test tests/unit',
    'rm -rf node_modules/src-map',
    'rm -rf .claude/worktrees/old',
    'rm src/pages/Old.tsx',
    'git clean -nfd',
    'grep "git reset --hard" docs/x.md',
    'git commit -m "docs: explain git push --force"',
    "git commit -F - <<'EOF'\nfix: stop git reset --hard\n\ngit reset --hard is risky\nEOF",
    'npm run build 2>&1 | tail -5',
    'wrangler pages secret put KEY --project-name=qesto',
    'npx wrangler d1 execute qesto_3_db --local --command "DELETE FROM users"',
  ])('allows: %s', (command) => {
    expect(bash(command)).toMatchObject({ code: 0, stderr: '' })
  })

  it('blocks a commit while an unlinked skipped test exists', () => {
    const file = join(project, 'tests/unit/a.test.ts')
    const skipped = ['it', 'skip("x", () => {})'].join('.')
    writeFileSync(file, `${skipped}\n`)
    expect(bash('git commit -m x').code).toBe(2)
    writeFileSync(file, `${skipped} // https://github.com/SolarnodeCC/Qesto/issues/1\n`)
    expect(bash('git commit -m x').code).toBe(0)
    rmSync(file)
  })

  it('passes advice to Claude as context', () => {
    const res = bash('npm install left-pad')
    expect(res.code).toBe(0)
    expect(context(res.stdout)).toContain('Cloudflare Workers')
  })
})

describe('pre-edit', () => {
  const edit = (file: string) =>
    run('pre-edit.mjs', { tool_name: 'Write', tool_input: { file_path: join(project, file) } }).code
  it.each(['.env', '.env.production', '.dev.vars', 'node_modules/x/index.js'])('blocks %s', (f) => {
    expect(edit(f)).toBe(2)
  })
  it.each(['.env.example', '.dev.vars.example', 'src/env.ts'])('allows %s', (f) => {
    expect(edit(f)).toBe(0)
  })
})

describe('post-edit', () => {
  const edited = (file: string, content: string) => {
    writeFileSync(join(project, file), content)
    return run('post-edit.mjs', { tool_name: 'Write', tool_input: { file_path: join(project, file) } })
  }
  it('flags a key written to a file', () => {
    expect(edited('src/a.ts', `const k = '${FAKE_KEY}'`).code).toBe(2)
  })
  it('matches absolute paths and names the doc to update', () => {
    const res = edited('src/pages/Home.tsx', 'export {}')
    expect(res.code).toBe(0)
    expect(context(res.stdout)).toContain('A11Y_FULL.md')
  })
})

describe('on-stop', () => {
  const stop = (active = false) => run('on-stop.sh', { hook_event_name: 'Stop', stop_hook_active: active })
  const fakeTypecheck = (exitCode: number) => {
    mkdirSync(join(project, 'node_modules/.bin'), { recursive: true })
    writeFileSync(join(project, 'node_modules/.bin/tsc'), '#!/bin/sh\n', { mode: 0o755 })
    writeFileSync(
      join(project, 'package.json'),
      JSON.stringify({ scripts: { typecheck: `echo TS2322 && exit ${exitCode}` } }),
    )
  }

  it('returns type errors, avoids loops, and skips a state that already passed', () => {
    writeFileSync(join(project, 'src/b.ts'), 'export {}')
    expect(stop()).toMatchObject({ code: 0, stdout: expect.stringContaining('Typecheck skipped') })
    fakeTypecheck(1)
    expect(stop()).toMatchObject({ code: 2, stderr: expect.stringContaining('TS2322') })
    expect(stop(true).code).toBe(0)
    fakeTypecheck(0)
    expect(stop().code).toBe(0)
    fakeTypecheck(1) // would fail if it ran again for the same TypeScript state
    expect(stop().code).toBe(0)
    writeFileSync(join(project, 'src/b.ts'), 'export const x = 1')
    expect(stop().code).toBe(2)
  }, 30_000)
})
