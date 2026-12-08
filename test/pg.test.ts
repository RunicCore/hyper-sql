// The Postgres wire client rows (spec #mapper, "The pull"). Each row is one rule; every row runs on any
// Host, so it also runs natively. Pure: no node:* import, so it builds under HyperTS strict.
import { hmacSha256, toHex } from '../src/digest.ts'
import type { ByteSocket, Host } from '../src/host.ts'
import { COVERS_ALL } from '../src/pull/files.ts'
import type { MapperOptions } from '../src/mapper/protocol.ts'
import { DEFAULT_TYPES } from '../src/mapper/typemap.ts'
import { NO_DATABASE_URL_MESSAGE, notInSchemaMessage, queryErrorMessage, transactionMessage } from '../src/pull/messages.ts'
import { pull } from '../src/pull/pull.ts'
import { lex } from '../src/mapper/lexer.ts'
import { sqlPiecesTraced } from '../src/mapper/sqltext.ts'
import { Describer } from '../src/pull/pg/describe.ts'
import { inScratchSchema } from '../src/pull/pg/tables.ts'
import { sourceOffset } from '../src/pull/pg/prepare.ts'
import { PgTypes } from '../src/pull/pg/types.ts'
import { PG_TYPES } from '../src/pg-types.ts'
import { assertNever } from '../src/never.ts'
import { SqlTransactionError, postgres } from '../src/runtime/postgres.ts'
import { renderTraced } from '../src/runtime/render.ts'
import type { PgClient, PgDb } from '../src/runtime/types.ts'
import { pgClient } from '../playground/src/pg-client.ts'
import { memoryHost } from './pull.test.ts'
import type { Row } from './pull.test.ts'
import type { BackendMessage } from '../src/pull/pg/frames.ts'
import { NON_ASCII_MESSAGE, ONLY_SCRAM_MESSAGE, ScramLogin } from '../src/pull/pg/scram.ts'
import type { ScramStep } from '../src/pull/pg/scram.ts'
import { DATABASE_URL, Session, openSession, pgMessage, readDatabaseUrl } from '../src/pull/pg/session.ts'
import type { Connection } from '../src/pull/pg/session.ts'
import { MessageStream, describeUnnamed, parseUnnamed, query, readMessages, saslInitialResponse, saslResponse, sslRequest, startupMessage, sync, terminate } from '../src/pull/pg/frames.ts'

function text(s: string): Uint8Array {
  return new TextEncoder().encode(s)
}

function showSteps(steps: readonly ScramStep[]): string {
  return JSON.stringify(steps.map((s) => (s.kind === 'send' ? { kind: s.kind, bytes: toHex(s.bytes) } : s)))
}

// The example of RFC 7677 section 3 (password "pencil").
const SERVER_FIRST = 'r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,s=W22ZaJ0SNY7soEsUEjb6gQ==,i=4096'
const CLIENT_FINAL = 'c=biws,r=rOprNGfwEbeRWgbNEkqO%hvYDpWUa2RaTCAfuxFIlj)hNlF$k0,p=dHzbZapWIk4jUhN+Ute9ytag9zjfMHgsqmmiz7AndVQ='
const SERVER_FINAL = 'v=6rriTRBi23WpRR/wtup+mMhUZUn/dB5nLTJRsjl95G4='

function bytes(h: string): Uint8Array {
  const out = new Uint8Array(h.length / 2)
  for (let i = 0; i < out.length; i++) out[i] = parseInt(h.slice(2 * i, 2 * i + 2), 16)
  return out
}

function same(what: string, got: string, want: string): string | undefined {
  return got === want ? undefined : what + ': got ' + got + ', want ' + want
}

// A message as JSON, with the bytes of a SASL message as text.
function show(messages: readonly BackendMessage[]): string {
  return JSON.stringify(messages.map((m) => (m.kind === 'authSaslContinue' || m.kind === 'authSaslFinal' ? { kind: m.kind, data: new TextDecoder().decode(m.data) } : m)))
}

// What the server sends, as bytes (made by an independent script of the protocol, not by frames.ts), and the messages that they decode to.
const BACKEND: readonly (readonly [string, string])[] = [
  ['520000000800000000', '{"kind":"authOk"}'],
  ['520000002a0000000a534352414d2d5348412d32353600534352414d2d5348412d3235362d504c55530000', '{"kind":"authSasl","mechanisms":["SCRAM-SHA-256","SCRAM-SHA-256-PLUS"]}'],
  ['520000000c0000000b723d6162', '{"kind":"authSaslContinue","data":"r=ab"}'],
  ['520000000c0000000c763d7879', '{"kind":"authSaslFinal","data":"v=xy"}'],
  ['520000000c0000000501020304', '{"kind":"authOther","code":5}'], // md5 with its salt
  ['450000001d534552524f52004d73796e746178206572726f720050380000', '{"kind":"error","message":"syntax error","position":8}'],
  ['450000000d4d6e6f20706f730000', '{"kind":"error","message":"no pos"}'],
  ['4500000046534552524f5200433432503138004d636f756c64206e6f742064657465726d696e6520646174612074797065206f6620706172616d65746572202431005031320000', '{"kind":"error","message":"could not determine data type of parameter $1","position":12,"sqlstate":"42P18"}'],
  ['740000000e000200000017ffffffff', '{"kind":"parameterDescription","oids":[23,4294967295]}'],
  ['540000002f0002696400000040000001000000170004ffffffff0000780000000000000000000019ffffffffffff0000', '{"kind":"rowDescription","columns":[{"name":"id","typeOid":23,"tableOid":16384,"column":1},{"name":"x","typeOid":25,"tableOid":0,"column":0}]}'],
  ['6e00000004', '{"kind":"noData"}'],
  ['44000000160003000000026162ffffffff00000002c3a9', '{"kind":"dataRow","values":["ab",null,"é"]}'],
  ['5a0000000554', '{"kind":"readyForQuery"}'],
  ['430000000d53454c454354203100', '{"kind":"commandComplete","tag":"SELECT 1"}'],
  ['3200000004', '{"kind":"other","type":"2"}'], // BindComplete
]

export const rows: readonly Row[] = [
  {
    name: 'a failure is a line that starts with "Postgres: " once, whether the wire code or the host threw it',
    check: () => same('messages', JSON.stringify([pgMessage(new Error('Postgres: the server closed the connection')), pgMessage(new Error('connect ECONNREFUSED')), pgMessage('boom')]), JSON.stringify(['Postgres: the server closed the connection', 'Postgres: connect ECONNREFUSED', 'Postgres: boom'])),
  },
  {
    name: 'pg frames: each message the pull sends has the bytes of the protocol (startup, SSLRequest, SASL initial and response, unnamed Parse, Describe, Sync, Query, Terminate)',
    check: () => {
      const got = [
        startupMessage({ user: 'u', database: 'd', applicationName: 'a' }), sslRequest(),
        saslInitialResponse('SCRAM-SHA-256', new TextEncoder().encode('n,,')), saslResponse(new TextEncoder().encode('abc')),
        parseUnnamed('select 1'), describeUnnamed(), sync(), query('select 1'), terminate(),
      ].map(toHex)
      return same('frames', got.join(' '), [
        '0000002e000300007573657200750064617461626173650064006170706c69636174696f6e5f6e616d6500610000', '0000000804d2162f',
        '7000000019534352414d2d5348412d32353600000000036e2c2c', '7000000007616263',
        '50000000100073656c6563742031000000', '44000000065300', '5300000004', '510000000d73656c656374203100', '5800000004',
      ].join(' '))
    },
  },
  {
    name: 'pg frames: the server messages decode to their fields (authentication, ErrorResponse message, position and SQLSTATE, ParameterDescription, RowDescription type, table and column, DataRow text and NULL, NoData, ReadyForQuery), and a message that the pull does not read is other',
    check: () => {
      const read = readMessages(bytes(BACKEND.map(([h]) => h).join('')))
      return same('messages', show(read.messages), '[' + BACKEND.map(([, m]) => m).join(',') + ']') ?? same('rest', String(read.rest.length), '0')
    },
  },
  {
    name: 'pg frames: a MessageStream gives the same messages whatever the chunks (cut at any byte into two, and one byte at a time)',
    check: () => {
      const all = bytes(BACKEND.map(([h]) => h).join(''))
      const want = show(readMessages(all).messages)
      const through = (chunks: readonly Uint8Array[]): string => {
        const stream = new MessageStream()
        return show(chunks.flatMap((c) => stream.push(c)))
      }
      for (let cut = 1; cut < all.length; cut++) {
        const f = same('cut at ' + String(cut), through([all.subarray(0, cut), all.subarray(cut)]), want)
        if (f !== undefined) return f
      }
      const single: Uint8Array[] = []
      for (let i = 0; i < all.length; i++) single.push(all.subarray(i, i + 1))
      return same('byte by byte', through(single), want)
    },
  },
  {
    name: 'pg frames: a message that the pull cannot take is an error, never a wrong value (a length under 4 or over the limit of one message, a field cut short, bytes left over, an unknown ReadyForQuery status, CopyIn, CopyOut and CopyBoth)',
    check: () => {
      const bad = ['5a00000003', '447fffffff', '44000000060001ffffff', '5a000000065400', '5a0000000558', '4700000007000000', '4800000007000000', '5700000007000000']
      const got = bad.map((h) => { try { readMessages(bytes(h)); return 'read' } catch (e) { return e instanceof Error ? e.message : 'other' } })
      const copy = 'Postgres: the server starts a COPY data stream, which the pull does not speak: take the COPY statement out of schema.sql'
      return same('refusals', JSON.stringify(got), JSON.stringify([
        'Postgres: a message of length 3', 'Postgres: a message of length 2147483647 is over the limit of 1073741823', 'Postgres: the "D" message is shorter than it says',
        'Postgres: the "Z" message is longer than it says', 'Postgres: ReadyForQuery with the status "X"', copy, copy, copy,
      ]))
    },
  },
  {
    name: 'DATABASE_URL: user, percent-escaped password, host, port, database and sslmode are read (port 5432 and sslmode disable when left out); a URL with no user, host or database, a bad port, a bad sslmode or another parameter is refused with a message that does not repeat the password',
    check: () => {
      const read = (url: string): unknown => {
        const r = readDatabaseUrl(url)
        return r.kind === 'ok' ? r.connection : r.message
      }
      const refusal = (what: string): string => 'DATABASE_URL ' + what + ' (postgres://user:password@host:port/database?sslmode=disable|require|verify-full)'
      return same('urls', JSON.stringify([
        read('postgres://u:p%40ss@h:6543/db?sslmode=require'), read('postgresql://u@[::1]/d%20b'),
        read('mysql://u:secret@h/db'), read('postgres://h/db'), read('postgres://u:secret@h'), read('postgres://u:secret@h:99999/db'),
        read('postgres://u:secret@h/db?sslmode=prefer'), read('postgres://u:secret@h/db?application_name=x'),
      ]), JSON.stringify([
        { host: 'h', port: 6543, user: 'u', password: 'p@ss', database: 'db', sslMode: 'require' },
        { host: '::1', port: 5432, user: 'u', password: '', database: 'd b', sslMode: 'disable' },
        refusal('is not a Postgres URL'), refusal('has no user'), refusal('has no database'), refusal('has the port 99999'),
        refusal('has sslmode=prefer; hyper-sql speaks disable, require and verify-full'), refusal('has the parameter "application_name"; only sslmode is read'),
      ]))
    },
  },
  {
    name: 'a position in the rendered SQL maps back to the file through the leaves (a token after a comment, a parameter, a token of a part that is on), whatever the spaces between the tokens',
    check: () => {
      const sql = 'SELECT a, /* c */ b\nFROM t WHERE x = :p /*if :q*/ AND yy = :q /*end*/'
      const lexed = lex(sql, 'postgres')
      if (lexed.kind === 'unclosed') return 'does not lex'
      const traced = sqlPiecesTraced('postgres', lexed.tokens)
      const { rendered, leaves } = renderTraced('postgres', traced.pieces, { values: ['q'], flags: [], sorts: new Map() })
      const at = (word: string): number | undefined => sourceOffset(leaves, traced.origins, rendered.text.indexOf(word))
      const wanted = ['b', 'FROM', '$1', 'AND', 'yy', '$2']
      return same('rendered', rendered.text, 'SELECT a, b FROM t WHERE x = $1 AND yy = $2')
        ?? same('offsets', JSON.stringify(wanted.map(at)), JSON.stringify([sql.indexOf(' b') + 1, sql.indexOf('FROM'), sql.indexOf(':p'), sql.indexOf('AND'), sql.indexOf('yy'), sql.indexOf(':q /*end*/')]))
        ?? same('inside a word', String(sourceOffset(leaves, traced.origins, rendered.text.indexOf('yy') + 1)), String(sql.indexOf('yy') + 1))
    },
  },
]

// A server's frames, made here: a message of a type byte and its body.
function backend(type: string, body: readonly number[]): Uint8Array {
  const out = new Uint8Array(5 + body.length)
  out[0] = type.charCodeAt(0)
  new DataView(out.buffer).setInt32(1, 4 + body.length)
  out.set(body, 5)
  return out
}

const readyFrame = (): Uint8Array => backend('Z', [73])
const doneFrame = (): Uint8Array => backend('C', [...text('OK'), 0])
const errorFrame = (message: string): Uint8Array => backend('E', [77, ...text(message), 0, 0])

function joined(frames: readonly Uint8Array[]): Uint8Array {
  const out = new Uint8Array(frames.reduce((n, f) => n + f.length, 0))
  let at = 0
  for (const f of frames) {
    out.set(f, at)
    at += f.length
  }
  return out
}

// A Session over a socket that gives the chunks of a script one by one, whatever the client writes; `reads` counts the reads.
function scripted(chunks: readonly Uint8Array[]): { readonly session: Session; readonly reads: () => number } {
  let n = 0
  const socket: ByteSocket = {
    read: () => Promise.resolve(chunks[n++]),
    write: () => {},
    close: () => {},
    startTls: () => Promise.reject(new Error('no TLS')),
  }
  return { session: new Session(socket), reads: () => n }
}

// The error that a promise ends with, or a note that it did not end with one.
function failure(run: () => Promise<unknown>): Promise<string> {
  return run().then(() => 'no error', (e: unknown) => (e instanceof Error ? e.message : String(e)))
}

// A row that runs a Session over a scripted socket (no server).
export interface ScriptedRow {
  readonly name: string
  readonly check: () => Promise<string | undefined>
}

export const scriptedRows: readonly ScriptedRow[] = [
  {
    name: 'pg pull: a schema.sql with a transaction statement (BEGIN, COMMIT after a table, PREPARE TRANSACTION after a function whose text holds COMMIT) is refused at that word before the pull connects; PREPARE name AS is none',
    check: async () => {
      const pulled = async (schema: string): Promise<unknown> => {
        const host: Host = { ...memoryHost(new Map([['/p/db/schema.sql', schema]]), undefined), env: () => 'postgres://u:p@h/d' }
        const r = await pull(host, PG_OPTIONS, COVERS_ALL, '/p')
        return r.kind === 'refused' ? r.lines : r
      }
      return same('refusals', JSON.stringify([
        await pulled('BEGIN;\nCREATE TABLE t (a int);'),
        await pulled('CREATE TABLE t (a int);\n  commit;'),
        await pulled("CREATE FUNCTION f() RETURNS text AS $$ SELECT 'COMMIT; END' $$ LANGUAGE sql;\nPREPARE TRANSACTION 'x';"),
        await pulled('PREPARE p AS SELECT 1;'),
      ]), JSON.stringify([
        ['db/schema.sql:1:1: ' + transactionMessage('BEGIN')], ['db/schema.sql:2:3: ' + transactionMessage('COMMIT')], ['db/schema.sql:2:1: ' + transactionMessage('PREPARE')],
        ['Postgres: no socket in a memory host'],
      ]))
    },
  },
  {
    name: 'pg describe: when the SAVEPOINT fails, the replies of the Parse, Describe and Sync that were sent with it are read to their ReadyForQuery before the error is raised',
    check: async () => {
      const { session, reads } = scripted([joined([errorFrame('savepoint failed'), readyFrame()]), joined([errorFrame('transaction is aborted'), readyFrame()])])
      const describer = new Describer(session, new PgTypes(session))
      return same('error', await failure(() => describer.describe('SELECT 1')), 'Postgres: savepoint failed') ?? same('reads', String(reads()), '2')
    },
  },
  {
    name: 'pg scratch schema: an error of the body is the error that is raised, also when the ROLLBACK after it fails too',
    check: async () => {
      const { session } = scripted([joined([doneFrame(), readyFrame()]), joined([doneFrame(), readyFrame()]), joined([errorFrame('rollback failed'), readyFrame()])])
      return same('error', await failure(() => inScratchSchema(session, 'CREATE TABLE t (a int)', async (): Promise<void> => { throw new Error('body failed') })), 'body failed')
    },
  },
]

// A row that needs the host's own SHA-256 (a real one, not the stand-in of test/fake-sha.ts).
export interface HashRow {
  readonly name: string
  readonly check: (host: Pick<Host, 'sha256'>) => string | undefined
}

function repeated(byte: number, n: number): Uint8Array {
  return new Uint8Array(n).fill(byte)
}

export const hashRows: readonly HashRow[] = [
  {
    name: 'hmacSha256 over the host SHA-256 equals the RFC 4231 vectors (a short key, a key of text, a key longer than a block)',
    check: (host) => {
      const text = (s: string): Uint8Array => new TextEncoder().encode(s)
      const got = [
        hmacSha256(host, repeated(0x0b, 20), text('Hi There')),
        hmacSha256(host, text('Jefe'), text('what do ya want for nothing?')),
        hmacSha256(host, repeated(0xaa, 131), text('Test Using Larger Than Block-Size Key - Hash Key First')),
      ].map(toHex)
      return same('hmac', got.join(' '), [
        'b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7',
        '5bdcc146bf60754e6a042426089575c75a003f089d2739839dec58b964ec3843',
        '60e431591ee0b67f0d8a26aacbf5b77f8e0bc6213728c5140546040f0ee37f54',
      ].join(' '))
    },
  },
  {
    name: 'ScramLogin replays the RFC 7677 SCRAM-SHA-256 example (the client-first and client-final messages, the server signature) and ends at ReadyForQuery',
    check: (host) => {
      const login = new ScramLogin(host, { username: 'user', password: 'pencil', nonce: 'rOprNGfwEbeRWgbNEkqO' })
      const steps = [
        login.onMessage({ kind: 'authSasl', mechanisms: ['SCRAM-SHA-256'] }),
        login.onMessage({ kind: 'authSaslContinue', data: text(SERVER_FIRST) }),
        login.onMessage({ kind: 'authSaslFinal', data: text(SERVER_FINAL) }),
        login.onMessage({ kind: 'authOk' }),
        login.onMessage({ kind: 'other', type: 'S' }),
        login.onMessage({ kind: 'readyForQuery' }),
      ]
      const want: ScramStep[] = [
        { kind: 'send', bytes: saslInitialResponse('SCRAM-SHA-256', text('n,,n=user,r=rOprNGfwEbeRWgbNEkqO')) }, { kind: 'send', bytes: saslResponse(text(CLIENT_FINAL)) },
        { kind: 'continue' }, { kind: 'continue' }, { kind: 'continue' }, { kind: 'ready' },
      ]
      return same('steps', showSteps(steps), showSteps(want))
    },
  },
  {
    name: 'ScramLogin refuses: a wrong server signature, an end with no signature, another login method (naming SCRAM as the only one), an authentication request after SCRAM started, and a password outside ASCII (naming the SASLprep limit)',
    check: (host) => {
      const open = (password: string): ScramLogin => new ScramLogin(host, { username: 'user', password, nonce: 'rOprNGfwEbeRWgbNEkqO' })
      const signed = (): ScramLogin => {
        const login = open('pencil')
        login.onMessage({ kind: 'authSasl', mechanisms: ['SCRAM-SHA-256'] })
        login.onMessage({ kind: 'authSaslContinue', data: text(SERVER_FIRST) })
        return login
      }
      const refusal = (s: ScramStep): string => (s.kind === 'refused' ? s.message : 'not refused: ' + s.kind)
      const got = [
        refusal(signed().onMessage({ kind: 'authSaslFinal', data: text('v=7rriTRBi23WpRR/wtup+mMhUZUn/dB5nLTJRsjl95G4=') })),
        refusal(signed().onMessage({ kind: 'authOk' })),
        refusal(signed().onMessage({ kind: 'readyForQuery' })),
        refusal(signed().onMessage({ kind: 'authOther', code: 3 })),
        refusal(open('pencil').onMessage({ kind: 'authOther', code: 5 })),
        refusal(open('pencil').onMessage({ kind: 'authSasl', mechanisms: ['SCRAM-SHA-256-PLUS'] })),
        refusal(open('pässword').onMessage({ kind: 'authSasl', mechanisms: ['SCRAM-SHA-256'] })),
        refusal(open('pencil').onMessage({ kind: 'error', message: 'password authentication failed for user "u"', position: undefined, sqlstate: undefined })),
      ]
      return same('refusals', JSON.stringify(got), JSON.stringify([
        'SCRAM: the server signature does not match', 'SCRAM: the server ended the login with no signature', 'SCRAM: the server ended the login with no signature', 'SCRAM: unexpected authentication request 3',
        ONLY_SCRAM_MESSAGE, ONLY_SCRAM_MESSAGE, NON_ASCII_MESSAGE, 'password authentication failed for user "u"',
      ]))
    },
  },
]

// A client of the server that the adapter runs over, and the end of its connection.
export interface Link {
  readonly client: PgClient
  readonly close: () => Promise<void>
}

// A row that needs a Postgres server: the host, and the URL of the server (a role with a password, no query part). `openPg` connects a real pg 8 client (the driver is a
// devDependency of the Node runner, so a pure row cannot import it).
export interface LiveEnv {
  readonly host: Host
  readonly url: string
  readonly root: string // this repository's folder
  readonly openPg: (c: Connection) => Promise<Link>
}

export interface LiveRow {
  readonly name: string
  readonly check: (env: LiveEnv) => Promise<string | undefined>
}

function connectionOf(url: string, sslmode: string): Connection | string {
  const r = readDatabaseUrl(url.split('?')[0] + '?sslmode=' + sslmode)
  return r.kind === 'ok' ? r.connection : r.message
}

const sessionRows: readonly LiveRow[] = [
  {
    name: 'pg session: the SCRAM login of a real server ends at ReadyForQuery plain and over TLS (the server says which), and verify-full refuses the self-signed certificate',
    check: async ({ host, url }) => {
      const seen: string[] = []
      for (const mode of ['disable', 'require']) {
        const c = connectionOf(url, mode)
        if (typeof c === 'string') return c
        const opened = await openSession(host, c)
        if (opened.kind === 'refused') return mode + ': ' + opened.message
        try {
          const rows = await opened.session.rows('SELECT ssl FROM pg_stat_ssl WHERE pid = pg_backend_pid()')
          seen.push(String(rows[0]?.[0]))
        } finally {
          opened.session.close()
        }
      }
      const strict = connectionOf(url, 'verify-full')
      if (typeof strict === 'string') return strict
      const refused = await openSession(host, strict)
      if (refused.kind === 'open') {
        refused.session.close()
        return 'verify-full opened a session on a self-signed certificate'
      }
      return same('tls of disable, require', seen.join(','), 'f,t')
    },
  },
  {
    name: 'pg session: a wrong password gives the server\'s own message',
    check: async ({ host, url }) => {
      const c = connectionOf(url, 'disable')
      if (typeof c === 'string') return c
      const wrong: Connection = { host: c.host, port: c.port, user: c.user, password: c.password + 'x', database: c.database, sslMode: 'disable' }
      const opened = await openSession(host, wrong)
      if (opened.kind === 'open') {
        opened.session.close()
        return 'a wrong password opened a session'
      }
      return same('message', opened.message, 'password authentication failed for user "' + c.user + '"')
    },
  },
]

// `body` on a session of the server (plain), which is closed after it; or the message that refused the login.
async function live(env: LiveEnv, body: (session: Session) => Promise<string | undefined>): Promise<string | undefined> {
  const c = connectionOf(env.url, 'disable')
  if (typeof c === 'string') return c
  const opened = await openSession(env.host, c)
  if (opened.kind === 'refused') return opened.message
  try {
    return await body(opened.session)
  } finally {
    opened.session.close()
  }
}

const PG_OPTIONS: MapperOptions = { dialect: 'postgres', schema: 'db/schema.sql', lock: 'sql.lock', sqliteStrict: true, types: DEFAULT_TYPES, columnCase: 'preserve' }

// A Host over the files of `mem` with the server of `env` as its socket, and DATABASE_URL as `url` (none: the pull has no server to ask).
function serverHost(env: LiveEnv, mem: Host, url: string | undefined): Host {
  return {
    readText: (path) => mem.readText(path), sha256: (bytes) => env.host.sha256(bytes), write: () => {}, writeText: (path, text) => mem.writeText(path, text), remove: (path) => mem.remove(path),
    list: (path) => mem.list(path), openSqlite: () => undefined, connect: (host, port) => env.host.connect(host, port), randomBytes: (n) => env.host.randomBytes(n),
    env: (name) => (name === DATABASE_URL ? url : undefined),
  }
}

const pullRows: readonly LiveRow[] = [
  {
    name: 'pg pull: the committed lock of test/sample-pg equals the pull of its schema and queries on the server and leaves no scratch schema; with no DATABASE_URL the pull gives one message',
    check: async (env) => {
      const dir = env.root + '/test/sample-pg'
      const [schema, want] = [dir + '/db/schema.sql', dir + '/sql.lock'].map((f) => env.host.readText(f))
      if (schema === undefined || want === undefined) return 'the schema or sql.lock of test/sample-pg is missing'
      const files = new Map<string, string>([['/p/db/schema.sql', schema]])
      for (const e of env.host.list(dir + '/src')) {
        const text = e.name.endsWith('.sql') ? env.host.readText(dir + '/src/' + e.name) : undefined
        if (text !== undefined) files.set('/p/src/' + e.name, text)
      }
      const without = await pull(serverHost(env, memoryHost(files, undefined), undefined), PG_OPTIONS, COVERS_ALL, '/p')
      const result = await pull(serverHost(env, memoryHost(files, undefined), env.url), PG_OPTIONS, COVERS_ALL, '/p')
      const left = await live(env, async (session) => {
        const rows = await session.rows("SELECT (SELECT count(*) FROM pg_namespace WHERE nspname = 'hyper_sql_pull')")
        return same('left on the server', JSON.stringify(rows), JSON.stringify([['0']]))
      })
      return same('no DATABASE_URL', JSON.stringify(without), JSON.stringify({ kind: 'refused', lines: [NO_DATABASE_URL_MESSAGE] }))
        ?? (result.kind === 'refused' ? result.lines.join('\n') : undefined)
        ?? same('lock', files.get('/p/sql.lock') ?? 'no lock written', want)
        ?? left
    },
  },
]

// The clients that the adapter rows run over: the package's own wire client (playground/src/pg-client.ts) and a real pg 8 client.
type ClientKind = 'wire' | 'pg'
const CLIENT_KINDS: readonly ClientKind[] = ['wire', 'pg']

async function openLink(env: LiveEnv, kind: ClientKind): Promise<Link | string> {
  const c = connectionOf(env.url, 'disable')
  if (typeof c === 'string') return c
  switch (kind) {
    case 'pg': return env.openPg(c)
    case 'wire': {
      const opened = await openSession(env.host, c)
      if (opened.kind === 'refused') return opened.message
      return { client: pgClient(opened.session), close: async () => { opened.session.close() } }
    }
    default: return assertNever(kind)
  }
}

// One check of the adapter, one row for each client: `check` gets postgres(client) over a connection of its own, and the same check must pass on both.
function adapterRows(name: string, check: (pdb: PgDb) => Promise<string | undefined>): readonly LiveRow[] {
  return CLIENT_KINDS.map((kind) => ({
    name: name + ' (' + kind + ' client)',
    check: async (env: LiveEnv) => {
      const link = await openLink(env, kind)
      if (typeof link === 'string') return link
      try {
        return await check(postgres(link.client))
      } finally {
        await link.close()
      }
    },
  }))
}

const textQuery = (text: string, writes = false): { readonly name: string; readonly text: string; readonly writes: boolean } => ({ name: text, text, writes })

const adapterTransactionRows = adapterRows(
  'pg.transaction on a real server: a body that throws is rolled back and its error rethrown, a body that returns is committed, and a COMMIT after a caught failed statement is refused and leaves nothing',
  async (pdb) => {
    const count = async (): Promise<string> => JSON.stringify(await pdb.all(textQuery('SELECT count(*) FROM hsql_tx'), [])) // int8 reaches the reads as text
    await pdb.all(textQuery('CREATE TEMP TABLE hsql_tx (n int PRIMARY KEY)', true), []) // a TEMP table: it belongs to this connection and goes with it
    const insert = (tx: PgDb, n: number): Promise<{ changes: number }> => tx.run({ name: 'insert', text: 'INSERT INTO hsql_tx VALUES ($1)', writes: true }, [n])
    const boom = new Error('boom')
    const thrown = await pdb.transaction(async (tx) => { await insert(tx, 1); throw boom }).then(() => 'no error', (e: unknown) => e === boom)
    const afterThrow = await count()
    const returned = await pdb.transaction(async (tx) => (await insert(tx, 2)).changes)
    const afterCommit = await count()
    const caught = await pdb.transaction(async (tx) => {
      await insert(tx, 3)
      await insert(tx, 3).catch(() => undefined) // a duplicate key: the statement fails and the transaction is aborted
      return 1
    }).then(() => 'no error', (e: unknown) => e instanceof SqlTransactionError)
    const left = await count()
    return same('rolled back', JSON.stringify([thrown, afterThrow]), JSON.stringify([true, '[["0"]]'])) ??
      same('committed', JSON.stringify([returned, afterCommit]), JSON.stringify([1, '[["1"]]'])) ??
      same('caught', JSON.stringify([caught, left]), JSON.stringify([true, '[["1"]]']))
  },
)

// What each type of the table of src/pg-types.ts gives the reads as the server writes it (the cell), and what a count of changes is.
const cellRows = adapterRows(
  'adapter cells on a real server: int8, numeric, date, timestamptz, jsonb, an array and an enum reach the reads as the server\'s text, bool as 1, int4 as a number, NULL as null; run counts the rows that a command changed, one @many gives its rows',
  async (pdb) => {
    await pdb.all(textQuery("SET TIME ZONE 'UTC'"), [])
    await pdb.all(textQuery("CREATE TYPE pg_temp.hsql_mood AS ENUM ('sad', 'ok')"), [])
    await pdb.all(textQuery('CREATE TEMP TABLE hsql_cells (n int PRIMARY KEY)'), [])
    const one = await pdb.one(textQuery(
      "SELECT 9007199254740993::int8, 12.50::numeric, date '2000-01-02', timestamptz '2026-01-02 03:04:05+00', '{\"a\": [1, 2]}'::jsonb, ARRAY[1, 2]::int4[], 'ok'::pg_temp.hsql_mood, NULL::text, true, 7::int4, $1::text",
    ), ['x y'])
    const added = await pdb.run(textQuery('INSERT INTO hsql_cells VALUES ($1), ($2), ($3)'), [3, 1, 2])
    const many = await pdb.all(textQuery('SELECT n FROM hsql_cells ORDER BY n'), [])
    return same('cells', JSON.stringify(one), JSON.stringify(['9007199254740993', '12.50', '2000-01-02', '2026-01-02 03:04:05+00', '{"a": [1, 2]}', '{1,2}', 'ok', null, 1, 7, 'x y'])) ??
      same('changes', JSON.stringify(added), JSON.stringify({ changes: 3 })) ??
      same('many', JSON.stringify(many), JSON.stringify([[1], [2], [3]]))
  },
)

// The OID of each row of the table of src/pg-types.ts is the run time's key for the type, and its name is the key of the mapper: both must be what the server says.
const typeRows: readonly LiveRow[] = [
  {
    name: 'adapter types: each row of the type table has the OID and the typname that pg_type gives it on the server',
    check: (env) =>
      live(env, async (session) => {
        const rows = await session.rows('SELECT oid, typname FROM pg_catalog.pg_type WHERE oid IN (' + PG_TYPES.map((t) => String(t.oid)).join(', ') + ')')
        const got = new Map<string, string>()
        for (const [oid, name] of rows) got.set(String(oid), String(name))
        for (const t of PG_TYPES) if (got.get(String(t.oid)) !== t.name) return 'oid ' + String(t.oid) + ': the table says ' + t.name + ', the server says ' + String(got.get(String(t.oid)))
        return undefined
      }),
  },
]

const adapterLiveRows: readonly LiveRow[] = [...adapterTransactionRows, ...cellRows, ...typeRows]

const errorRows: readonly LiveRow[] = [
  {
    name: 'pg errors: a typo in a column name, a bad table and an error inside an /*if*/ part are each shown as path:line:column: the server\'s message, at the place in the file; a column of a table that schema.sql did not make (pg_class) is one such line, and a column of a view of schema.sql is none; a position after an emoji counts characters, not UTF-16 units',
    check: async (env) => {
      const files = new Map<string, string>([
        ['/p/db/schema.sql', 'CREATE TABLE users (id bigint PRIMARY KEY, name text NOT NULL);\nCREATE VIEW names AS SELECT name FROM users;'],
        ['/p/src/outside.sql', 'SELECT relname FROM pg_class'],
        ['/p/src/view.sql', 'SELECT name FROM names'],
        ['/p/src/emoji.sql', "SELECT '\u{1F600}' AS e, nme FROM users"],
        ['/p/src/typo.sql', '-- @name typo\nSELECT id,\n       nam\nFROM users\n'],
        ['/p/src/table.sql', 'SELECT id\nFROM usrs\n'],
        ['/p/src/part.sql', 'SELECT id FROM users\nWHERE id > 0\n/*if :name*/ AND nme = :name /*end*/\n'],
      ])
      const mem = memoryHost(files, undefined)
      const host = serverHost(env, mem, env.url)
      const result = await pull(host, PG_OPTIONS, COVERS_ALL, '/p')
      return same('lines', JSON.stringify(result.kind === 'refused' ? [...result.lines].sort() : result), JSON.stringify([
        'src/emoji.sql:1:19: ' + queryErrorMessage('column "nme" does not exist'),
        'src/outside.sql:1:1: ' + notInSchemaMessage('pg_class'), 'src/part.sql:3:18: ' + queryErrorMessage('column "nme" does not exist'), 'src/table.sql:2:6: ' + queryErrorMessage('relation "usrs" does not exist'), 'src/typo.sql:3:8: ' + queryErrorMessage('column "nam" does not exist'),
      ]))
    },
  },
]

export const liveRows: readonly LiveRow[] = [...sessionRows, ...pullRows, ...adapterLiveRows, ...errorRows]
