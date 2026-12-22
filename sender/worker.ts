// Passes a notification on to the phone it's for. Apple and the others only
// take one from a server that signs for it, which a web page can't do. It runs on
// Cloudflare's free plan. See "Notifications" in docs/SYNC.md.
//
// It keeps nothing and can't read anything: a message arrives scrambled for the
// phone it's going to (src/db/seal.ts). What lets someone send to a phone is
// knowing its address, which only the people in its owner's group do.
import { toBytes, toText } from '../src/db/seal.ts'

export interface Env {
  /** The key it signs with, as a JWK. A secret: only Cloudflare has it (see setup.mjs). */
  VAPID: string
  /** The pages it takes messages from, separated by spaces. */
  PAGES: string
}

/** Where push services take messages. Anything else, and this would be a way to reach any address at all. */
const SERVICES = [/^[\w-]+\.push\.apple\.com$/, /^fcm\.googleapis\.com$/, /^[\w-]+\.push\.services\.mozilla\.com$/, /^[\w-]+\.notify\.windows\.com$/]

/** The most a push service takes, as text. */
const LONGEST = 6_000
const DAY = 86_400

const encoded = (value: unknown) => toText(new Uint8Array(new TextEncoder().encode(JSON.stringify(value))))

/** The public half, in the form a browser asks for when it signs up. */
function publicKey(jwk: JsonWebKey): string {
  const [x, y] = [toBytes(jwk.x!), toBytes(jwk.y!)]
  return toText(new Uint8Array([4, ...x, ...y]))
}

/** Says who is sending, which is what the phone agreed to. Good for half a day, though each is only used once. */
async function signature(jwk: JsonWebKey, service: string, about: string): Promise<string> {
  const { kty, crv, x, y, d } = jwk
  const key = await crypto.subtle.importKey('jwk', { kty, crv, x, y, d } as JsonWebKey, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign'])
  const claims = { aud: service, exp: Math.floor(Date.now() / 1000) + DAY / 2, sub: about }
  const said = `${encoded({ typ: 'JWT', alg: 'ES256' })}.${encoded(claims)}`
  const sign = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(said))
  return `vapid t=${said}.${toText(sign)}, k=${publicKey(jwk)}`
}

function serviceOf(address: unknown): URL | undefined {
  if (typeof address !== 'string' || !URL.canParse(address)) return undefined
  const url = new URL(address)
  const plain = url.protocol === 'https:' && !url.port && !url.username && !url.password
  return plain && SERVICES.some((s) => s.test(url.hostname)) ? url : undefined
}

async function pass(request: Request, env: Env): Promise<{ status: number } | undefined> {
  const text = await request.text()
  if (text.length > LONGEST) return undefined
  let message: { to?: unknown; body?: unknown; ttl?: unknown }
  try {
    message = JSON.parse(text)
  } catch {
    return undefined
  }
  const service = serviceOf(message?.to)
  if (!service || typeof message.body !== 'string' || !/^[\w-]+$/.test(message.body)) return undefined
  const ttl = Math.min(2 * DAY, Math.max(60, Math.round(Number(message.ttl)) || 0))
  const answer = await fetch(service, {
    method: 'POST',
    headers: {
      TTL: String(ttl),
      Urgency: 'high',
      'Content-Type': 'application/octet-stream',
      'Content-Encoding': 'aes128gcm',
      // The app's own address, which a push service can look at if something is wrong.
      Authorization: await signature(JSON.parse(env.VAPID), service.origin, env.PAGES.split(' ')[0]!),
    },
    body: toBytes(message.body),
  })
  return { status: answer.status }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const from = request.headers.get('Origin')
    const page = env.PAGES.split(' ').find((p) => new URL(p).origin === from)
    const headers = { 'Cache-Control': 'no-store', Vary: 'Origin', ...(page ? { 'Access-Control-Allow-Origin': from! } : {}) }
    const { pathname } = new URL(request.url)
    if (request.method === 'GET' && pathname === '/key') return Response.json({ key: publicKey(JSON.parse(env.VAPID)) }, { headers })
    if (request.method !== 'POST' || pathname !== '/send') return new Response('Not here', { status: 404, headers })
    if (!page) return new Response('Not from there', { status: 403, headers })
    try {
      const passed = await pass(request, env)
      return passed ? Response.json(passed, { headers }) : new Response("That's not a message", { status: 400, headers })
    } catch {
      return new Response("Couldn't reach it", { status: 502, headers })
    }
  },
}
