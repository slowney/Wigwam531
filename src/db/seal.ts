// Scrambles a message so that only the phone it's for can read it: not the
// sender in between, and not Apple. This is what every push service expects
// (RFC 8291, with the format from RFC 8188), so it's the phone itself that opens it.

type Bytes = Uint8Array<ArrayBuffer>

export const toText = (bytes: ArrayBuffer | Bytes): string =>
  btoa(String.fromCharCode(...new Uint8Array(bytes)))
    .replaceAll('+', '-')
    .replaceAll('/', '_')
    .replaceAll('=', '')

export const toBytes = (text: string): Bytes => Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0))

function joined(...parts: Bytes[]): Bytes {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const part of parts) {
    out.set(part, at)
    at += part.length
  }
  return out
}

const utf8 = (text: string): Bytes => new Uint8Array(new TextEncoder().encode(text))
const CURVE = { name: 'ECDH', namedCurve: 'P-256' } as const

async function derive(secret: Bytes, salt: Bytes, info: Bytes, length: number): Promise<Bytes> {
  const key = await crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits'])
  return new Uint8Array(await crypto.subtle.deriveBits({ name: 'HKDF', hash: 'SHA-256', salt, info }, key, length * 8))
}

/** One record is all a message takes. */
const RECORD = 4096

/** `fixed` is only for checking it against the example in the standard. Otherwise both are new for every message. */
export async function seal(
  message: string,
  to: { p256dh: string; auth: string },
  fixed?: { keys: CryptoKeyPair; salt: Bytes },
): Promise<Bytes> {
  const theirs = toBytes(to.p256dh)
  const { publicKey, privateKey } = fixed?.keys ?? ((await crypto.subtle.generateKey(CURVE, true, ['deriveBits'])) as CryptoKeyPair)
  const salt = fixed?.salt ?? crypto.getRandomValues(new Uint8Array(16))
  const ours = new Uint8Array(await crypto.subtle.exportKey('raw', publicKey))
  const theirKey = await crypto.subtle.importKey('raw', theirs, CURVE, false, [])
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: 'ECDH', public: theirKey }, privateKey, 256))

  const secret = await derive(shared, toBytes(to.auth), joined(utf8('WebPush: info\0'), theirs, ours), 32)
  const key = await crypto.subtle.importKey('raw', await derive(secret, salt, utf8('Content-Encoding: aes128gcm\0'), 16), 'AES-GCM', false, ['encrypt'])
  const iv = await derive(secret, salt, utf8('Content-Encoding: nonce\0'), 12)
  // A 2 marks the end of the last record, which is also the first.
  const plain = joined(utf8(message), new Uint8Array([2]))
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, plain))

  const size = new Uint8Array(4)
  new DataView(size.buffer).setUint32(0, RECORD)
  return joined(salt, size, new Uint8Array([ours.length]), ours, sealed)
}
