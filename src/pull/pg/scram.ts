// The login of the Postgres pull: SCRAM-SHA-256 (RFC 5802, RFC 7677) as the one method. ScramLogin takes the server's messages in
// order and says what to send; it holds every rule of the login in one place: SCRAM is the only method, after the offer only the
// SCRAM steps and AuthenticationOk may come, the server's signature must verify, and ReadyForQuery before that is a refusal. The
// hash is the Host's (hmac and the rest are made from it, digest.ts). The client nonce comes from the caller (newNonce gives one
// from the Host's random bytes). Pure.
import { xorBytes } from '../../bytes.ts'
import { hmacSha256 } from '../../digest.ts'
import type { Host } from '../../host.ts'
import { assertNever } from '../../never.ts'
import type { BackendMessage } from './frames.ts'
import { saslInitialResponse, saslResponse } from './frames.ts'

const MECHANISM = 'SCRAM-SHA-256'
const GS2_HEADER = 'n,,' // no channel binding, no authorization identity
const MAX_ITERATIONS = 1000000 // a server's count that costs minutes of hashing is refused (Postgres gives 4096 by default)
const ENCODER = new TextEncoder()
const DECODER = new TextDecoder()
const CLIENT_KEY_BYTES = ENCODER.encode('Client Key')
const SERVER_KEY_BYTES = ENCODER.encode('Server Key')

export const ONLY_SCRAM_MESSAGE = 'Postgres: the server asks for another login method; hyper-sql speaks only SCRAM-SHA-256 (set password_encryption = scram-sha-256 and give the role a new password)'
export const NON_ASCII_MESSAGE = 'Postgres: the password has characters outside ASCII; hyper-sql does not do SASLprep (RFC 4013), so SCRAM-SHA-256 takes an ASCII password only'

// What the caller does with the server message that it gave to onMessage.
export type ScramStep =
  | { readonly kind: 'send'; readonly bytes: Uint8Array } // write this frame, then read the next message
  | { readonly kind: 'continue' } // nothing to send; read the next message
  | { readonly kind: 'ready' } // logged in, and the server is ready for queries
  | { readonly kind: 'refused'; readonly message: string }

type Phase =
  | { readonly kind: 'offer' } // waiting for the server to offer SASL
  | { readonly kind: 'first' } // the client-first message is sent
  | { readonly kind: 'final'; readonly serverSignature: Uint8Array } // the client-final message is sent
  | { readonly kind: 'signed' } // the server's signature verified
  | { readonly kind: 'authenticated' } // AuthenticationOk came

export interface ScramOptions {
  readonly username: string // the RFC 7677 vector has one; Postgres ignores it and takes the startup user, so the pull gives ''
  readonly password: string
  readonly nonce: string // the client nonce: printable ASCII with no comma
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

export function toBase64(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const [a, b, c] = [bytes[i] ?? 0, bytes[i + 1] ?? 0, bytes[i + 2] ?? 0]
    const n = (a << 16) | (b << 8) | c
    out += B64.charAt(n >> 18) + B64.charAt((n >> 12) & 63) + (i + 1 < bytes.length ? B64.charAt((n >> 6) & 63) : '=') + (i + 2 < bytes.length ? B64.charAt(n & 63) : '=')
  }
  return out
}

const GS2_B64 = toBase64(ENCODER.encode(GS2_HEADER))

// A client nonce: 18 random bytes as base64, which is printable ASCII with no comma.
export function newNonce(host: Pick<Host, 'randomBytes'>): string {
  return toBase64(host.randomBytes(18))
}

// The bytes of a padded base64 text, or undefined when the text is not one.
function fromBase64(text: string): Uint8Array | undefined {
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]*={0,2}$/.test(text)) return undefined
  const out: number[] = []
  for (let i = 0; i < text.length; i += 4) {
    const quad = text.slice(i, i + 4)
    const n = [...quad].reduce((acc, ch) => (acc << 6) | (ch === '=' ? 0 : B64.indexOf(ch)), 0)
    out.push(n >> 16, (n >> 8) & 255, n & 255)
    if (quad.endsWith('==')) out.length -= 2
    else if (quad.endsWith('=')) out.length -= 1
  }
  return Uint8Array.from(out)
}

function equalBytes(a: Uint8Array, b: Uint8Array): boolean {
  let diff = a.length ^ b.length
  for (let i = 0; i < a.length; i++) diff |= (a[i] ?? 0) ^ (b[i] ?? 0)
  return diff === 0
}

// The attributes of a SCRAM message: `r=...,s=...,i=...` as key and value.
function attributes(message: string): ReadonlyMap<string, string> {
  const out = new Map<string, string>()
  for (const part of message.split(',')) out.set(part.charAt(0), part.slice(2))
  return out
}

// Hi (RFC 5802 section 2.2): PBKDF2 with HMAC-SHA-256, one 32-byte block.
export function hi(host: Pick<Host, 'sha256'>, password: Uint8Array, salt: Uint8Array, iterations: number): Uint8Array {
  const first = new Uint8Array(salt.length + 4)
  first.set(salt, 0)
  first[first.length - 1] = 1
  let u = hmacSha256(host, password, first)
  const out = Uint8Array.from(u)
  for (let i = 1; i < iterations; i++) {
    u = hmacSha256(host, password, u)
    for (let k = 0; k < out.length; k++) out[k] = (out[k] ?? 0) ^ (u[k] ?? 0)
  }
  return out
}

const refuse = (message: string): ScramStep => ({ kind: 'refused', message })

export class ScramLogin {
  private phase: Phase = { kind: 'offer' }
  private readonly host: Pick<Host, 'sha256'>
  private readonly options: ScramOptions
  private readonly bare: string // the client-first message without its header

  constructor(host: Pick<Host, 'sha256'>, options: ScramOptions) {
    this.host = host
    this.options = options
    this.bare = 'n=' + options.username.split('=').join('=3D').split(',').join('=2C') + ',r=' + options.nonce
  }

  // The next message of the server during the login, up to ReadyForQuery.
  onMessage(m: BackendMessage): ScramStep {
    switch (m.kind) {
      case 'authSasl': return this.offer(m.mechanisms)
      case 'authSaslContinue': return this.serverFirst(DECODER.decode(m.data))
      case 'authSaslFinal': return this.serverFinal(DECODER.decode(m.data))
      case 'authOk':
        if (this.phase.kind !== 'signed') return refuse(this.phase.kind === 'offer' ? ONLY_SCRAM_MESSAGE : 'SCRAM: the server ended the login with no signature')
        this.phase = { kind: 'authenticated' }
        return { kind: 'continue' }
      case 'authOther': return refuse(this.phase.kind === 'offer' ? ONLY_SCRAM_MESSAGE : 'SCRAM: unexpected authentication request ' + String(m.code))
      case 'error': return refuse(m.message)
      case 'readyForQuery': return this.phase.kind === 'authenticated' ? { kind: 'ready' } : refuse('SCRAM: the server ended the login with no signature')
      case 'other': return { kind: 'continue' } // ParameterStatus, BackendKeyData, NoticeResponse
      case 'parameterDescription':
      case 'rowDescription':
      case 'noData':
      case 'commandComplete':
      case 'dataRow': return refuse('Postgres: a ' + m.kind + ' message during the login')
      default: return assertNever(m)
    }
  }

  private offer(mechanisms: readonly string[]): ScramStep {
    if (this.phase.kind !== 'offer') return refuse('SCRAM: unexpected authentication request 10')
    if (!mechanisms.includes(MECHANISM)) return refuse(ONLY_SCRAM_MESSAGE)
    if (/[^\x00-\x7f]/.test(this.options.password)) return refuse(NON_ASCII_MESSAGE)
    this.phase = { kind: 'first' }
    return { kind: 'send', bytes: saslInitialResponse(MECHANISM, ENCODER.encode(GS2_HEADER + this.bare)) }
  }

  private serverFirst(text: string): ScramStep {
    if (this.phase.kind !== 'first') return refuse('SCRAM: unexpected authentication request 11')
    const f = attributes(text)
    const [nonce, salt, count] = [f.get('r'), f.get('s'), f.get('i')]
    const saltBytes = salt === undefined ? undefined : fromBase64(salt)
    const iterations = count !== undefined && /^\d+$/.test(count) ? Number(count) : 0
    if (nonce === undefined || !nonce.startsWith(this.options.nonce) || nonce.length === this.options.nonce.length || saltBytes === undefined || iterations < 1 || iterations > MAX_ITERATIONS || f.has('m')) {
      return refuse('SCRAM: bad server-first message')
    }
    const password = ENCODER.encode(this.options.password)
    const salted = hi(this.host, password, saltBytes, iterations)
    const clientKey = hmacSha256(this.host, salted, CLIENT_KEY_BYTES)
    const withoutProof = 'c=' + GS2_B64 + ',r=' + nonce
    const authMessage = ENCODER.encode(this.bare + ',' + text + ',' + withoutProof)
    const clientSignature = hmacSha256(this.host, this.host.sha256(clientKey), authMessage)
    const proof = xorBytes(clientKey, clientSignature)
    const serverKey = hmacSha256(this.host, salted, SERVER_KEY_BYTES)
    this.phase = { kind: 'final', serverSignature: hmacSha256(this.host, serverKey, authMessage) }
    return { kind: 'send', bytes: saslResponse(ENCODER.encode(withoutProof + ',p=' + toBase64(proof))) }
  }

  private serverFinal(text: string): ScramStep {
    if (this.phase.kind !== 'final') return refuse('SCRAM: unexpected authentication request 12')
    const f = attributes(text)
    const error = f.get('e')
    if (error !== undefined) return refuse('SCRAM: the server refused the login: ' + error)
    const got = fromBase64(f.get('v') ?? '')
    if (got === undefined || !equalBytes(got, this.phase.serverSignature)) return refuse('SCRAM: the server signature does not match')
    this.phase = { kind: 'signed' }
    return { kind: 'continue' }
  }
}
