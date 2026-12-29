// Opens the app on a pretend iPhone (Edge or Chrome, without a window), does what
// it's told and takes pictures. It works from any terminal, and two phones can be
// open at once.
//
//   npm run look -- progress                       a screen, with demo data
//   npm run look -- progress tap="6 months"        and after a tap
//   npm run look -- phone=alice group phone=bob group
//
// Every word is a step, done in order:
//   progress, settings/garage   go to that screen (home is the first one)
//   tap="Save"                  tap what says that; tap="Edit#2" is the second one
//   fill="Name=Sam"             fill in a field, by its label
//   scroll=400                  scroll down, or up with -400
//   until="Everything saved"    wait until the screen says that, up to 30 seconds
//   wait=1500                   wait that many ms
//   shot, shot=name             take a picture now; there's always one at the end
//   text                        print the words on the screen
//   js="innerWidth"             print what this comes to
//   offline, online             lose the connection, and get it back
//   size=375x667                another phone, here an iPhone SE
//   phone=bob                   switch to another phone, with its own storage
//   fresh, empty                start this phone over, with demo data or with nothing
//
// A phone keeps its storage until fresh or empty. Two runs at once need two names.
import { spawn } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, relative } from 'node:path'
import { setTimeout as wait } from 'node:timers/promises'
import { fileURLToPath } from 'node:url'

const root = fileURLToPath(new URL('..', import.meta.url))
const cache = join(root, 'node_modules/.cache/wigwam-look')
const pictures = join(cache, 'pictures')
// The trial server only takes sign-ins from this address.
const HOME_PORT = 5173
const BROWSERS = [
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
]

const appAt = (port) => `http://localhost:${port}/Wigwam531/`

// --- What runs inside the page ------------------------------------------------

/** Resolves once nothing has changed on the screen for a moment. */
const settled = () =>
  new Promise((done) => {
    let quiet = setTimeout(done, 300)
    new MutationObserver(() => {
      clearTimeout(quiet)
      quiet = setTimeout(done, 300)
    }).observe(document, { subtree: true, childList: true, attributes: true, characterData: true })
    setTimeout(done, 4000)
  })

/** Where to tap for these words: exactly them first, then the shortest that has them. */
function findTarget(words, nth) {
  const name = (e) => (e.getAttribute('aria-label') || e.innerText || e.placeholder || e.value || '').replace(/\s+/g, ' ').trim()
  const layer = [...document.querySelectorAll('[role=dialog]')].at(-1) ?? document
  const all = [...layer.querySelectorAll('button, a, label, input, select, textarea, summary, [role=button]')].filter((e) => e.checkVisibility() && name(e))
  const wanted = words.toLowerCase()
  const exact = all.filter((e) => name(e).toLowerCase() === wanted)
  const loose = all.filter((e) => name(e).toLowerCase().includes(wanted)).sort((a, b) => name(a).length - name(b).length)
  const hit = (exact.length ? exact : loose)[nth - 1]
  if (!hit) return { choices: [...new Set(all.map((e) => name(e).slice(0, 60)))] }
  hit.scrollIntoView({ block: 'center', behavior: 'instant' })
  const { x, y, width, height } = hit.getBoundingClientRect()
  const at = { x: x + width / 2, y: y + height / 2 }
  const top = document.elementFromPoint(at.x, at.y)
  const covered = top && !hit.contains(top) && !top.contains(hit)
  return { ...at, off: hit.disabled === true, covered: covered ? name(top).slice(0, 40) || top.className : undefined }
}

/** Puts the cursor in the field with this label, with what's in it selected. */
function focusField(label) {
  const wanted = label.toLowerCase()
  const field = [...document.querySelectorAll('input, textarea, select')].findLast((e) =>
    [e.getAttribute('aria-label'), e.placeholder, ...[...(e.labels ?? [])].map((l) => l.innerText)].some((t) => t?.toLowerCase().includes(wanted)),
  )
  field?.scrollIntoView({ block: 'center', behavior: 'instant' })
  field?.focus()
  field?.select?.()
  return field !== undefined
}

/** What a person would trip over, and a picture doesn't always show. */
function troubles() {
  const say = (e) => (e.getAttribute('aria-label') || e.innerText || e.className || e.tagName).toString().replace(/\s+/g, ' ').trim().slice(0, 40)
  const inside = (e, x, y) => e.contains(document.elementFromPoint(x, y))
  const small = []
  for (const control of document.querySelectorAll('button, a, input, select, textarea, summary, [role=button]')) {
    // A checkbox is as big as its label.
    const e = control.closest('label') ?? control
    if (!e.checkVisibility()) continue
    const { x, y, width, height } = e.getBoundingClientRect()
    const [cx, cy] = [x + width / 2, y + height / 2]
    if (!inside(e, cx, cy)) continue
    // A small button can still catch taps around it, so try where a finger would land.
    const tall = height >= 47 || (inside(e, cx, cy - 23) && inside(e, cx, cy + 23))
    const wide = width >= 43 || (inside(e, cx - 21, cy) && inside(e, cx + 21, cy))
    if (!tall || !wide) small.push(`${say(e)} (${Math.round(width)} × ${Math.round(height)})`)
  }
  // A row that scrolls sideways by itself is fine. The screen or a sheet doing it isn't.
  const scrolls = (e) => e && !e.matches('.scroller, .sheet') && (/auto|scroll/.test(getComputedStyle(e).overflowX) || scrolls(e.parentElement))
  const wide = [...document.querySelectorAll('.app *')].filter((e) => e.checkVisibility() && e.getBoundingClientRect().right > innerWidth + 1 && !scrolls(e.parentElement))
  const cut = [...document.querySelectorAll('.app *')].filter((e) => e.checkVisibility() && getComputedStyle(e).textOverflow === 'ellipsis' && e.scrollWidth > e.clientWidth + 1)
  return { 'Small to tap': small, 'Wider than the screen': wide.map(say), 'Text cut short': cut.map(say) }
}

// --- One phone ----------------------------------------------------------------

class Phone {
  errors = []
  #waiting = new Map()
  #sent = 0

  constructor(name, app) {
    this.name = name
    this.app = app
    this.folder = join(cache, 'phones', name)
  }

  async open() {
    const path = BROWSERS.find(existsSync)
    if (!path) throw new Error(`No Edge or Chrome at ${BROWSERS.join(', ')}`)
    const portFile = join(this.folder, 'DevToolsActivePort')
    try {
      rmSync(portFile, { force: true })
    } catch {
      throw new Error(`"${this.name}" is open in another run. Give this one another name: phone=second`)
    }
    mkdirSync(this.folder, { recursive: true })
    this.browser = spawn(path, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${this.folder}`, '--no-first-run', '--no-default-browser-check', '--hide-scrollbars', 'about:blank'], { stdio: 'ignore' })
    let port
    for (let i = 0; !port; i++) {
      if (i > 100) throw new Error(`"${this.name}" didn't start`)
      await wait(100)
      if (existsSync(portFile)) port = readFileSync(portFile, 'utf8').split('\n')[0]
    }
    const pages = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()
    this.socket = new WebSocket(pages.find((p) => p.type === 'page').webSocketDebuggerUrl)
    await new Promise((ok, no) => {
      this.socket.onopen = ok
      this.socket.onerror = () => no(new Error("Can't reach the browser"))
    })
    this.socket.onmessage = ({ data }) => this.#hear(JSON.parse(data))
    await Promise.all([this.send('Page.enable'), this.send('Runtime.enable'), this.send('Log.enable'), this.send('Network.enable')])
    // As it is once it's on the home screen.
    await this.send('Page.addScriptToEvaluateOnNewDocument', { source: `Object.defineProperty(navigator, 'standalone', { value: true })` })
    await this.size(393, 852)
    await this.load('')
  }

  #hear({ id, method, params, error, result }) {
    if (id) {
      const { done, fail } = this.#waiting.get(id)
      this.#waiting.delete(id)
      return error ? fail(new Error(error.message)) : done(result)
    }
    if (method === 'Runtime.exceptionThrown') this.errors.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
    if (method === 'Runtime.consoleAPICalled' && params.type === 'error') this.errors.push(params.args.map((a) => a.value ?? a.description).join(' '))
    if (method === 'Log.entryAdded' && params.entry.level === 'error') this.errors.push(`${params.entry.text} ${params.entry.url ?? ''}`)
  }

  send(method, params = {}) {
    const id = ++this.#sent
    this.socket.send(JSON.stringify({ id, method, params }))
    return new Promise((done, fail) => this.#waiting.set(id, { done, fail }))
  }

  async run(what, ...args) {
    const expression = typeof what === 'string' ? what : `(${what})(${args.map((a) => JSON.stringify(a)).join()})`
    const { result, exceptionDetails } = await this.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true })
    if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
    return result.value
  }

  /** A sign-in reloads the page, and a promise from before that never comes back. */
  async settle() {
    for (let i = 0; i < 20; i++) {
      const ready = await Promise.race([this.run(settled).then(() => this.run(`!!document.querySelector('#root > *')`)), wait(5000)]).catch(() => false)
      if (ready) return
      await wait(250)
    }
    throw new Error(`"${this.name}" shows nothing${this.errors.length ? `:\n${this.errors.join('\n')}` : ''}`)
  }

  async size(width, height) {
    await this.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1.5, mobile: true })
    await this.send('Emulation.setTouchEmulationEnabled', { enabled: true })
    // The notch and the home bar. An iPhone SE has neither.
    const insets = height > 700 ? { top: 59, bottom: 34 } : { top: 20, bottom: 0 }
    await this.send('Emulation.setSafeAreaInsetsOverride', { insets })
  }

  async load(screen) {
    await this.send('Page.navigate', { url: `${this.app}#/${screen}` })
    await this.settle()
  }

  async go(screen) {
    await this.run(`location.hash = ${JSON.stringify(`#/${screen === 'home' ? '' : screen}`)}`)
    await this.settle()
  }

  async tap(words) {
    const [, text, nth] = words.match(/^(.*?)(?:#(\d+))?$/s)
    const at = await this.run(findTarget, text, Number(nth ?? 1))
    if (at.choices) throw new Error(`Nothing to tap says "${words}". These do: ${at.choices.join(' | ')}`)
    if (at.off) throw new Error(`"${words}" is there, but switched off`)
    if (at.covered) this.errors.push(`"${words}" is under something else: ${at.covered}`)
    // Any faster counts as a double tap, and the app ignores the second one (useTapGuard).
    await wait(500)
    await this.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: at.x, y: at.y }] })
    await this.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    await this.settle()
  }

  async fill(pair) {
    const [label, ...rest] = pair.split('=')
    if (!(await this.run(focusField, label))) throw new Error(`No field is called "${label}"`)
    await this.send('Input.insertText', { text: rest.join('=') })
    await this.settle()
  }

  /** Waits through a reload too. */
  async until(words) {
    const says = `document.body.innerText.toLowerCase().includes(${JSON.stringify(words.toLowerCase())})`
    for (let i = 0; i < 120; i++) {
      if (await Promise.race([this.run(says), wait(1000)]).catch(() => false)) return this.settle()
      await wait(250)
    }
    throw new Error(`The screen never said "${words}"`)
  }

  async start(withDemo) {
    const origin = new URL(this.app).origin
    await this.send('Page.navigate', { url: 'about:blank' })
    await this.send('Storage.clearDataForOrigin', { origin, storageTypes: 'all' })
    await this.load('')
    if (withDemo) await this.demo()
  }

  /** On a phone that nobody has set up yet. */
  async demo() {
    const words = 'Load demo data'
    if ((await this.run(findTarget, words, 1)).choices) return
    await this.tap(words)
    for (let i = 0; i < 60 && !(await this.run(findTarget, words, 1)).choices; i++) await wait(250)
    await this.settle()
  }

  async picture(name) {
    const { data } = await this.send('Page.captureScreenshot', { format: 'png' })
    const file = join(pictures, `${this.name}-${name}.png`)
    writeFileSync(file, Buffer.from(data, 'base64'))
    console.log(`Picture: ${relative(root, file).replaceAll('\\', '/')}`)
    for (const [what, where] of Object.entries(await this.run(troubles))) {
      if (where.length) console.log(`  ${what}: ${[...new Set(where)].slice(0, 6).join(' | ')}${where.length > 6 ? ` … ${where.length} in all` : ''}`)
    }
  }

  async close() {
    if (this.socket?.readyState === WebSocket.OPEN) {
      const gone = new Promise((done) => this.browser.once('exit', done))
      this.send('Browser.close').catch(() => {})
      await Promise.race([gone, wait(5000)])
    }
    this.browser?.kill()
  }
}

// --- The app ------------------------------------------------------------------

/** Whether the dev server at this port runs the code in this folder, and not in another worktree. */
async function serves(port) {
  const reply = await fetch(`${appAt(port)}src/main.tsx`, { signal: AbortSignal.timeout(3000) }).catch(() => undefined)
  if (!reply) return undefined
  return (await reply.text()).includes(`"${join(root, 'src/main.tsx').replaceAll('\\', '/')}"`)
}

/** The dev server that's running, or one for as long as this takes. */
async function findApp() {
  for (let port = HOME_PORT; port < HOME_PORT + 10; port++) {
    const mine = await serves(port)
    if (mine) return { app: appAt(port) }
    if (mine === false) continue
    const vite = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), '--port', String(port), '--strictPort'], { cwd: root, stdio: 'ignore' })
    for (let i = 0; i < 60; i++) {
      await wait(250)
      if (await serves(port)) return { app: appAt(port), vite }
      if (vite.exitCode !== null) break
    }
    vite.kill()
  }
  throw new Error("Couldn't start the app")
}

const steps = process.argv.slice(2)
if (!steps.length) {
  console.log(readFileSync(fileURLToPath(import.meta.url), 'utf8').split('\nimport')[0].replaceAll(/^\/\/ ?/gm, ''))
  process.exit(0)
}

mkdirSync(pictures, { recursive: true })
const phones = new Map()
let phone
let shots = 0
let failed = false
const { app, vite } = await findApp()

/** The one in hand, opened the first time it's needed. */
async function pick(name) {
  phone = phones.get(name)
  if (phone) return
  phone = new Phone(name, app)
  phones.set(name, phone)
  await phone.open()
}

const DO = {
  phone: () => {},
  tap: (v) => phone.tap(v),
  fill: (v) => phone.fill(v),
  scroll: async (v) => {
    await phone.run(`(document.querySelector('.sheet') ?? document.querySelector('.scroller')).scrollBy(0, ${Number(v)})`)
    await phone.settle()
  },
  until: (v) => phone.until(v),
  wait: (v) => wait(Number(v)),
  shot: (v) => phone.picture(v ?? ++shots),
  text: async () => console.log(await phone.run('document.body.innerText')),
  js: async (v) => console.log(JSON.stringify(await phone.run(v))),
  offline: () => phone.send('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }),
  online: () => phone.send('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }),
  size: (v) => phone.size(...v.split('x').map(Number)),
  fresh: () => phone.start(true),
  empty: () => phone.start(false),
}

try {
  let untouched = true
  for (const step of steps) {
    const [, verb, value] = step.match(/^([a-z]+)(?:=([\s\S]*))?$/) ?? []
    const known = verb !== undefined && Object.hasOwn(DO, verb)
    if (verb === 'phone') {
      await pick(value)
      untouched = true
      continue
    }
    if (!phone) await pick('phone')
    if (untouched && verb !== 'empty' && verb !== 'fresh') await phone.demo()
    untouched = false
    await (known ? DO[verb](value) : phone.go(step.replace(/^\//, '')))
  }
  if (!/^shot\b/.test(steps.at(-1))) await phone.picture(++shots)
} catch (e) {
  failed = true
  console.error(`Stopped: ${e.message}`)
  await phone?.picture('stopped').catch(() => {})
}

for (const { name, errors } of phones.values()) {
  if (errors.length) console.log(`Errors on "${name}":\n  ${[...new Set(errors)].slice(0, 8).join('\n  ')}`)
}
await Promise.all([...phones.values()].map((p) => p.close()))
vite?.kill()
process.exit(failed ? 1 : 0)
