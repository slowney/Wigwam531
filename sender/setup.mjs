// Puts the sender (worker.ts) on Cloudflare, or runs it here for the dev build.
//
//   node sender/setup.mjs          on Cloudflare: signs you in there, puts it up, and prints its address
//   node sender/setup.mjs local    on this computer, at http://localhost:8788
//
// The key it signs with is made here once and handed straight to Cloudflare,
// which never shows it again. It isn't saved or printed. Every phone that turned
// notifications on did so for that one key, so an existing one is never replaced.
import { spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = fileURLToPath(new URL('.', import.meta.url))
const LOCAL_KEY = join(here, '.dev.vars')

const wrangler = (args, options = {}) =>
  spawnSync(`npx --yes wrangler@4.177.0 ${args}`, { cwd: here, shell: true, stdio: 'inherit', encoding: 'utf8', ...options })

const must = (result, what) => {
  if (result.status !== 0) {
    console.error(`\n${what}`)
    process.exit(1)
  }
  return result
}

async function makeKey() {
  const { privateKey } = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign'])
  const { kty, crv, x, y, d } = await crypto.subtle.exportKey('jwk', privateKey)
  return JSON.stringify({ kty, crv, x, y, d })
}

if (process.argv[2] === 'local') {
  // Only good for this computer, and git ignores it.
  if (!existsSync(LOCAL_KEY)) {
    writeFileSync(LOCAL_KEY, `PAGES="https://slowney.github.io/Wigwam531/ http://localhost:5173/Wigwam531/"\nVAPID='${await makeKey()}'\n`)
  }
  wrangler('dev --port 8788')
} else {
  if (!/"loggedIn":\s*true/.test(wrangler('whoami --json', { stdio: ['ignore', 'pipe', 'ignore'] }).stdout ?? '')) {
    must(wrangler('login'), "Signing in to Cloudflare didn't work. Run this again to try once more.")
  }
  const folder = mkdtempSync(join(tmpdir(), 'wigwam-sender-'))
  const report = join(folder, 'deploy.ndjson')
  must(wrangler('deploy', { env: { ...process.env, WRANGLER_OUTPUT_FILE_PATH: report } }), "Putting it up didn't work.")
  const lines = readFileSync(report, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
  rmSync(folder, { recursive: true })
  const address = lines.find((l) => l.type === 'deploy')?.targets?.[0]

  const listed = must(wrangler('secret list --format json', { stdio: ['ignore', 'pipe', 'inherit'] }), "Couldn't see whether it has a key.")
  if (!listed.stdout.includes('"VAPID"')) {
    must(wrangler('secret put VAPID', { stdio: ['pipe', 'inherit', 'inherit'], input: await makeKey() }), "Giving it a key didn't work.")
  }
  console.log(`\nDone. The sender's address: ${address}`)
}
