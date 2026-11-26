// A Postgres session for the pull (spec #mapper, "The pull"): connect over host.connect, optional TLS after SSLRequest, startup, the
// SCRAM login (scram.ts) up to ReadyForQuery. The Session then reads the server's messages in order (`next`), runs a simple query
// (`simple`, `rows`) and closes. The URL is DATABASE_URL, which holds the password: it comes from the environment only and no message
// repeats it. Pure over the Host.
import { concatBytes } from '../../bytes.ts'
import type { ByteSocket, Host } from '../../host.ts'
import { assertNever } from '../../never.ts'
import type { BackendMessage } from './frames.ts'
import { MessageStream, query, sslRequest, startupMessage, terminate } from './frames.ts'
import { ScramLogin, newNonce } from './scram.ts'

export const DATABASE_URL = 'DATABASE_URL'

export type SslMode = 'disable' | 'require' | 'verify-full' // require encrypts and accepts any certificate; verify-full checks it against the host name

export interface Connection {
  readonly host: string
  readonly port: number
  readonly user: string
  readonly password: string
  readonly database: string
  readonly sslMode: SslMode
}

export type UrlRead =
  | { readonly kind: 'ok'; readonly connection: Connection }
  | { readonly kind: 'bad'; readonly message: string }

const URL_FORM = /^postgres(?:ql)?:\/\/(?:([^:@/?#]*)(?::([^@/?#]*))?@)?(\[[^\]]*\]|[^:/?#]*)(?::(\d*))?(?:\/([^?#]*))?(?:\?([^#]*))?$/
const bad = (why: string): UrlRead => ({ kind: 'bad', message: DATABASE_URL + ' ' + why + ' (postgres://user:password@host:port/database?sslmode=disable|require|verify-full)' })

function sslModeOf(text: string): SslMode | undefined {
  return text === 'disable' || text === 'require' || text === 'verify-full' ? text : undefined
}

// The connection that DATABASE_URL names. The port is 5432 and sslmode is disable when left out; sslmode is the one parameter.
export function readDatabaseUrl(url: string): UrlRead {
  const m = URL_FORM.exec(url)
  if (m === null) return bad('is not a Postgres URL')
  let user: string
  let password: string
  let database: string
  try {
    user = decodeURIComponent(m[1] ?? '')
    password = decodeURIComponent(m[2] ?? '')
    database = decodeURIComponent(m[5] ?? '')
  } catch {
    return bad('has a bad percent escape')
  }
  const host = (m[3] ?? '').replace(/^\[(.*)\]$/, '$1')
  const port = m[4] === undefined || m[4] === '' ? 5432 : Number(m[4])
  if (host === '') return bad('has no host')
  if (user === '') return bad('has no user')
  if (database === '') return bad('has no database')
  if (port < 1 || port > 65535) return bad('has the port ' + String(port))
  let sslMode: SslMode = 'disable'
  for (const pair of (m[6] ?? '').split('&')) {
    if (pair === '') continue
    const eq = pair.indexOf('=')
    const [key, value] = eq < 0 ? [pair, ''] : [pair.slice(0, eq), pair.slice(eq + 1)]
    const mode = sslModeOf(value)
    if (key !== 'sslmode') return bad('has the parameter ' + JSON.stringify(key) + '; only sslmode is read')
    if (mode === undefined) return bad('has sslmode=' + value + '; hyper-sql speaks disable, require and verify-full')
    sslMode = mode
  }
  return { kind: 'ok', connection: { host, port, user, password, database, sslMode } }
}

const PREFIX = 'Postgres: '

// A failure as a line of a refusal. The wire code throws messages that already start with the prefix, and a failure of the host (a
// connection that did not open) does not: this is the one place that adds it, once.
export function pgMessage(e: unknown): string {
  const text = e instanceof Error ? e.message : String(e)
  return text.startsWith(PREFIX) ? text : PREFIX + text
}

export type Rows = readonly (readonly (string | null)[])[]

// A cell that the query's shape promises (a catalog read): text, or a thrown bug when it is missing or NULL.
export function textAt(row: readonly (string | null)[], i: number): string {
  const cell = row[i]
  if (cell === undefined || cell === null) throw new Error('Postgres: cell ' + String(i) + ' of a catalog row is missing or NULL')
  return cell
}

export function numberAt(row: readonly (string | null)[], i: number): number {
  const n = Number(textAt(row, i))
  if (!Number.isInteger(n)) throw new Error('Postgres: cell ' + String(i) + ' of a catalog row is not an integer')
  return n
}

export type SimpleResult =
  | { readonly kind: 'rows'; readonly rows: Rows }
  | { readonly kind: 'error'; readonly message: string; readonly position: number | undefined }

export class Session {
  private readonly socket: ByteSocket
  private pending: BackendMessage[] = []
  private readonly stream = new MessageStream()

  constructor(socket: ByteSocket) {
    this.socket = socket
  }

  // Writes the frames as one chunk.
  send(frames: readonly Uint8Array[]): void {
    this.socket.write(concatBytes(frames))
  }

  // The next message of the server. Throws when the connection ends or a frame is wrong.
  async next(): Promise<BackendMessage> {
    for (;;) {
      const m = this.pending.shift()
      if (m !== undefined) return m
      const chunk = await this.socket.read()
      if (chunk === undefined) throw new Error('Postgres: the server closed the connection')
      for (const message of this.stream.push(chunk)) this.pending.push(message)
    }
  }

  // The messages up to the next ReadyForQuery (which is not in the list).
  async untilReady(): Promise<readonly BackendMessage[]> {
    const out: BackendMessage[] = []
    for (let m = await this.next(); m.kind !== 'readyForQuery'; m = await this.next()) out.push(m)
    return out
  }

  // A simple query: the rows of its data (text or NULL), or the server's error.
  async simple(sql: string): Promise<SimpleResult> {
    this.send([query(sql)])
    const rows: (readonly (string | null)[])[] = []
    let failure: SimpleResult | undefined
    for (const m of await this.untilReady()) {
      if (m.kind === 'dataRow') rows.push(m.values)
      else if (m.kind === 'error' && failure === undefined) failure = { kind: 'error', message: m.message, position: m.position }
    }
    return failure ?? { kind: 'rows', rows }
  }

  // The rows of a query that must work (a catalog read): the server's error is thrown.
  async rows(sql: string): Promise<Rows> {
    const r = await this.simple(sql)
    if (r.kind === 'error') throw new Error('Postgres: ' + r.message)
    return r.rows
  }

  close(): void {
    this.send([terminate()])
    this.socket.close()
  }
}

export type Opened =
  | { readonly kind: 'open'; readonly session: Session }
  | { readonly kind: 'refused'; readonly message: string }

type Door = Pick<Host, 'connect' | 'sha256' | 'randomBytes'>

// TLS when asked, startup and SCRAM; the message that refuses the login, or undefined once the server is ready.
async function handshake(host: Door, socket: ByteSocket, session: Session, c: Connection): Promise<string | undefined> {
  if (c.sslMode !== 'disable') {
    socket.write(sslRequest())
    const answer = await socket.read()
    if (answer === undefined || answer.length !== 1 || answer[0] !== 83) return 'Postgres: the server did not agree to TLS (sslmode=' + c.sslMode + ')' // 'S' is one byte; more bytes are not the server's answer
    await socket.startTls(c.host, c.sslMode === 'verify-full')
  }
  socket.write(startupMessage({ user: c.user, database: c.database, applicationName: 'hyper-sql' }))
  const login = new ScramLogin(host, { username: '', password: c.password, nonce: newNonce(host) })
  for (;;) {
    const step = login.onMessage(await session.next())
    switch (step.kind) {
      case 'send': session.send([step.bytes]); break
      case 'continue': break
      case 'ready': return undefined
      case 'refused': return step.message
      default: return assertNever(step)
    }
  }
}

// A session in which the server is ready for queries, or why it is not: the server's own message (a wrong password), a refused
// method, a TLS failure or a connection that did not open.
export async function openSession(host: Door, c: Connection): Promise<Opened> {
  let socket: ByteSocket | undefined
  try {
    socket = await host.connect(c.host, c.port)
    const session = new Session(socket)
    const refused = await handshake(host, socket, session, c)
    if (refused === undefined) return { kind: 'open', session }
    socket.close()
    return { kind: 'refused', message: refused }
  } catch (e) {
    socket?.close()
    return { kind: 'refused', message: pgMessage(e) }
  }
}
