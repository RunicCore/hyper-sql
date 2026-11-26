// The Postgres door of a browser tab: a Host `connect` and `env` over a PGlite instance (@electric-sql/pglite), so the pull runs its own Session code (src/pull/pg/session.ts)
// against a database that lives in the tab. The loaded instance is a parameter, as the SQLite module of sqlite.ts is, and the part of it that this file uses is the interface
// below: this file imports no package, so no program that builds natively reaches PGlite (its own types need the Node and Emscripten ones, which the tsconfig leaves out).
// PGlite is no server: it has no startup, no login and no TLS. The socket answers the startup message itself and hands every later frame to `execProtocolRaw`, whose answer is
// what the server would write up to its ReadyForQuery. The Session accepts no login but SCRAM-SHA-256 (scram.ts refuses AuthenticationOk without it, so a server cannot skip the
// login), so the socket plays the server side of SCRAM over the empty password: there is no password and nothing to protect, and one iteration keeps the key derivation
// cheap on both sides. sslmode is `disable`; an SSLRequest is answered `N` (no TLS), and `startTls` is refused.
import { concatBytes } from '../../src/bytes.ts'
import { hmacSha256 } from '../../src/digest.ts'
import type { ByteSocket, Host } from '../../src/host.ts'
import { assertNever } from '../../src/never.ts'
import { hi, toBase64 } from '../../src/pull/pg/scram.ts'

// The part of a PGlite instance that the socket uses.
export interface PgliteProtocol {
  execProtocolRaw(message: Uint8Array): Promise<Uint8Array>
}

// What the socket takes from the Host that it is part of: the hash and the random source of the SCRAM server.
type Entropy = Pick<Host, 'sha256' | 'randomBytes'>

const PROTOCOL_VERSION = 196608 // 3.0
const SSL_REQUEST_CODE = 80877103
const TERMINATE = 88 // 'X'
const MECHANISM = 'SCRAM-SHA-256'
const ITERATIONS = 1

const encoder = new TextEncoder()
const decoder = new TextDecoder()

// A backend message: the type byte, the int32 length (itself and the body), the body.
function tagged(type: string, body: Uint8Array): Uint8Array {
  const out = new Uint8Array(5 + body.length)
  new DataView(out.buffer).setInt32(1, 4 + body.length)
  out[0] = type.charCodeAt(0)
  out.set(body, 5)
  return out
}

function int32s(...values: number[]): Uint8Array {
  const out = new Uint8Array(4 * values.length)
  const view = new DataView(out.buffer)
  values.forEach((v, i) => view.setInt32(4 * i, v))
  return out
}

const parameterStatus = (name: string, value: string): Uint8Array => tagged('S', encoder.encode(name + '\0' + value + '\0'))

// Authentication request `code` with its data (the SASL mechanisms, the server-first message, the server-final message).
const authentication = (code: number, data: Uint8Array): Uint8Array => tagged('R', concatBytes([int32s(code), data]))

// What a server writes once the login is done. The pull's Session reads none of the ParameterStatus lines (they are the two that a client needs to read text: the encoding and
// the string-literal rule); the key data is for a cancel request, which PGlite has no process to take.
const LOGGED_IN = [
  authentication(0, new Uint8Array(0)),
  parameterStatus('client_encoding', 'UTF8'),
  parameterStatus('standard_conforming_strings', 'on'),
  tagged('K', int32s(0, 0)),
  tagged('Z', encoder.encode('I')),
]

const NO_TLS = Uint8Array.of(78) // 'N'
const ROLLBACK = tagged('Q', encoder.encode('ROLLBACK\0')) // a simple query: with no transaction open it is a warning, whose answer nobody reads

// The first Int32 after the length of a frame with no type byte: the protocol version of a startup message, or the code of an SSLRequest.
function codeOf(frame: Uint8Array): number | undefined {
  return frame.length < 8 ? undefined : new DataView(frame.buffer, frame.byteOffset, frame.byteLength).getInt32(4)
}

// The data of a SASLInitialResponse ('p': mechanism, int32 length, data) or of a SASLResponse ('p': data), as text.
function saslData(frame: Uint8Array, initial: boolean): string {
  const body = frame.subarray(5)
  return decoder.decode(initial ? body.subarray(body.indexOf(0) + 5) : body)
}

// Where the socket is in the login. `first`: SASL offered, the client-first message is next. `proof`: server-first sent, the client-final message is next.
type Phase =
  | { readonly kind: 'starting' }
  | { readonly kind: 'first' }
  | { readonly kind: 'proof'; readonly clientFirstBare: string; readonly serverFirst: string; readonly salted: Uint8Array }
  | { readonly kind: 'ready' }

class PgliteSocket implements ByteSocket {
  private readonly db: PgliteProtocol
  private readonly entropy: Entropy
  private phase: Phase = { kind: 'starting' }
  private queue: Promise<void> = Promise.resolve()
  private readonly answers: Uint8Array[] = []
  private failure: unknown
  private closed = false
  private wake: (() => void) | undefined

  constructor(db: PgliteProtocol, entropy: Entropy) {
    this.db = db
    this.entropy = entropy
  }

  private deliver(...answer: Uint8Array[]): void {
    this.answers.push(concatBytes(answer))
    this.wake?.()
  }

  private fail(e: unknown): void {
    this.failure ??= e
    this.wake?.()
  }

  async read(): Promise<Uint8Array | undefined> {
    for (;;) {
      const answer = this.answers.shift()
      if (answer !== undefined) return answer
      if (this.failure !== undefined) throw this.failure
      if (this.closed) return undefined
      await new Promise<void>((resolve) => { this.wake = resolve })
    }
  }

  // The server-first message to the client-first message that holds the client nonce.
  private serverFirst(clientFirst: string): void {
    const clientFirstBare = clientFirst.replace(/^n,,/, '')
    const nonce = /(?:^|,)r=([^,]*)/.exec(clientFirstBare)?.[1]
    if (nonce === undefined) throw new Error('Postgres: PGlite got a SASL message with no nonce')
    const salt = this.entropy.randomBytes(16)
    const serverFirst = 'r=' + nonce + toBase64(this.entropy.randomBytes(18)) + ',s=' + toBase64(salt) + ',i=' + String(ITERATIONS)
    this.phase = { kind: 'proof', clientFirstBare, serverFirst, salted: hi(this.entropy, new Uint8Array(0), salt, ITERATIONS) }
    this.deliver(authentication(11, encoder.encode(serverFirst)))
  }

  // The server-final message to the client-final message: the server signature over the whole exchange (the proof of the client is not checked: there is no password).
  private serverFinal(clientFinal: string, phase: Extract<Phase, { readonly kind: 'proof' }>): void {
    const withoutProof = clientFinal.slice(0, clientFinal.lastIndexOf(',p='))
    const authMessage = encoder.encode(phase.clientFirstBare + ',' + phase.serverFirst + ',' + withoutProof)
    const serverKey = hmacSha256(this.entropy, phase.salted, encoder.encode('Server Key'))
    this.phase = { kind: 'ready' }
    this.deliver(authentication(12, encoder.encode('v=' + toBase64(hmacSha256(this.entropy, serverKey, authMessage)))), ...LOGGED_IN)
  }

  write(bytes: Uint8Array): void {
    try {
      this.step(bytes)
    } catch (e) {
      this.fail(e)
    }
  }

  private step(bytes: Uint8Array): void {
    const phase = this.phase
    switch (phase.kind) {
      case 'starting': {
        const code = codeOf(bytes)
        if (code === SSL_REQUEST_CODE) this.deliver(NO_TLS)
        else if (code === PROTOCOL_VERSION) {
          this.phase = { kind: 'first' }
          this.deliver(authentication(10, encoder.encode(MECHANISM + '\0\0')))
        } else throw new Error('Postgres: PGlite got a startup message of protocol ' + String(code))
        return
      }
      case 'first': return this.serverFirst(saslData(bytes, true))
      case 'proof': return this.serverFinal(saslData(bytes, false), phase)
      case 'ready':
        if (bytes[0] === TERMINATE) { // PGlite has no connection to end and the instance outlives the session; a server drops the transaction of a connection that ends, so this does the same
          this.queue = this.queue.then(() => this.db.execProtocolRaw(ROLLBACK)).then(() => undefined, (e: unknown) => { this.fail(e) })
          return
        }
        this.queue = this.queue.then(() => this.db.execProtocolRaw(bytes)).then((answer) => { this.deliver(answer) }, (e: unknown) => { this.fail(e) })
        return
      default: return assertNever(phase)
    }
  }

  close(): void {
    this.closed = true
    this.wake?.()
  }

  startTls(): Promise<void> {
    return Promise.reject(new Error('Postgres: PGlite has no TLS'))
  }
}

// The URL that DATABASE_URL holds for a PGlite pull: a user and no password (the login takes any), a name for host and database that no network sees, and sslmode disable.
const DOOR = { user: 'pglite', host: 'pglite', database: 'pglite' }
const DATABASE_URL = `postgres://${DOOR.user}@${DOOR.host}/${DOOR.database}`

// The `connect` and `env` of a Host that reaches the PGlite instance: `{ ...host, ...pgliteDoor(db, host) }`. Every connection is a new socket on the same instance.
export function pgliteDoor(db: PgliteProtocol, entropy: Entropy): Pick<Host, 'connect' | 'env'> {
  return {
    connect: () => Promise.resolve(new PgliteSocket(db, entropy)),
    env: (name) => (name === 'DATABASE_URL' ? DATABASE_URL : undefined),
  }
}
