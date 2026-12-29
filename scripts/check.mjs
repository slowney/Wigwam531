// Everything that has to be right before a push: the tests, the types and the
// build, all at once.
//
//   npm run check             about 20 seconds
//   npm run check -- again    even if these same files have passed already
//
// Every push runs it (.githooks/pre-push). A pass is remembered for exactly
// these files, so a push right after one doesn't wait for a second.
import { spawn, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const modules = join(root, 'node_modules')
const PASSED = join(modules, '.cache/wigwam-check')

const JOBS = {
  tests: ['vitest/vitest.mjs', 'run'],
  types: ['typescript/bin/tsc'],
  build: ['vite/bin/vite.js', 'build'],
}

function git(args, env = {}) {
  const { status, stdout, stderr } = spawnSync('git', args, { cwd: root, encoding: 'utf8', env: { ...process.env, ...env } })
  if (status !== 0) throw new Error(`git ${args[0]}: ${stderr}`)
  return stdout.trim()
}

/** Git's own name for the files as they are now, committed or not. Worked out on a copy, so nothing gets staged. */
function fingerprint() {
  const folder = mkdtempSync(join(tmpdir(), 'wigwam-check-'))
  const index = join(folder, 'index')
  try {
    copyFileSync(git(['rev-parse', '--path-format=absolute', '--git-path', 'index']), index)
    git(['add', '--all'], { GIT_INDEX_FILE: index })
    return git(['write-tree'], { GIT_INDEX_FILE: index })
  } finally {
    rmSync(folder, { recursive: true })
  }
}

const run = ([name, [path, ...args]]) =>
  new Promise((done) => {
    const child = spawn(process.execPath, [join(modules, path), ...args], { cwd: root, env: { ...process.env, NO_COLOR: '1' } })
    let said = ''
    child.stdout.on('data', (d) => (said += d))
    child.stderr.on('data', (d) => (said += d))
    child.on('close', (code) => done({ name, ok: code === 0, said }))
  })

/** What went wrong, without the long list of what didn't. */
function trouble(said) {
  const from = said.search(/^.*\bFAIL\b/m)
  const lines = said.slice(Math.max(from, 0)).trim().split('\n')
  return from < 0 ? lines.slice(-60).join('\n') : lines.slice(0, 80).join('\n')
}

if (!existsSync(modules)) {
  console.error('Run `npm ci` first: this folder has no node_modules. A new worktree starts without one.')
  process.exit(1)
}

if (process.argv.includes('push')) {
  const loose = git(['status', '--porcelain'])
  if (loose) console.log(`Not committed, so not in this push, though the check includes them:\n${loose}`)
}

const before = fingerprint()
if (!process.argv.includes('again') && existsSync(PASSED) && readFileSync(PASSED, 'utf8') === before) {
  console.log('Already checked: nothing has changed since these files passed.')
  process.exit(0)
}

const results = await Promise.all(Object.entries(JOBS).map(run))
for (const { name, ok, said } of results) {
  const count = said.match(/Tests\s+(\d+ passed.*)/)?.[1]
  console.log(`${ok ? 'ok    ' : 'FAILED'} ${name}${count ? `: ${count}` : ''}`)
}
for (const { name, ok, said } of results) if (!ok) console.error(`\n--- ${name}\n${trouble(said)}`)

if (results.some((r) => !r.ok)) process.exit(1)
// Files that changed meanwhile weren't the ones that passed.
if (fingerprint() === before) {
  mkdirSync(dirname(PASSED), { recursive: true })
  writeFileSync(PASSED, before)
}
