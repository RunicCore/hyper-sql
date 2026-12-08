// The mapper test table. Each row is one rule of the spec (#mapper and #rules): a case is
// a project (files, options, version) sent through the real protocol frames, and `check` judges what came back.
// New rules add rows here. Pure: no node:* import, so it builds under HyperTS strict. test/run.js runs it under Node.
import { sha256Hex } from '../src/digest.ts'
import type { MapperHost } from '../src/host.ts'
import { asObject, asString, field } from '../src/json.ts'
import type { Dialect } from '../src/mapper/dialect.ts'
import { formsOf } from '../src/mapper/forms.ts'
import { lex } from '../src/mapper/lexer.ts'
import type { Token } from '../src/mapper/lexer.ts'
import { normalizedSql, sqlHash, staleFinding } from '../src/mapper/hash.ts'
import type { LockColumn, LockForm, LockTable, LockTableColumn } from '../src/mapper/lock.ts'
import { readLock } from '../src/mapper/lockfile.ts'
import { emitCtx, importLines, paramsInterface, rowInterface } from '../src/mapper/emit-types.ts'
import { VirtualModule, originalPlace } from '../src/mapper/spans.ts'
import { sqlPieces } from '../src/mapper/sqltext.ts'
import { renderSql } from '../src/runtime/render.ts'
import type { Finding } from '../src/mapper/place.ts'
import type { ItemType, OutCol } from '../src/mapper/items.ts'
import type { JsonShape } from '../src/mapper/json-shape.ts'
import type { ParamOut } from '../src/mapper/params.ts'
import { readParts } from '../src/mapper/parts.ts'
import { jsonOf, readFunction, readOf } from '../src/mapper/reads.ts'
import { typeQuery, typeStatement } from '../src/mapper/query.ts'
import type { StatementTyping } from '../src/mapper/query.ts'
import { resolve, scopeOf } from '../src/mapper/scope.ts'
import type { Base, Scope, Sources } from '../src/mapper/scope.ts'
import { readSchemaFile } from '../src/mapper/schema.ts'
import { readShape } from '../src/mapper/shape.ts'
import type { Body, FromTree, Query, SelectItem } from '../src/mapper/shape.ts'
import { readQueryFile } from '../src/mapper/statements.ts'
import type { Statement } from '../src/mapper/statements.ts'
import { Mapper, encodeFrame, readFrames } from '../src/mapper/protocol.ts'
import { fakeSha256 } from './fake-sha.ts'
import { DEFAULT_TYPES, NO_DB_TYPES, tsOfDbType, typeMapOf } from '../src/mapper/typemap.ts'
import type { LockType } from '../src/mapper/lock.ts'
import type { TypeMap } from '../src/mapper/typemap.ts'
import { MESSAGES, STALE_MESSAGE, annotateMessage, annotationMessage, badLockMessage, errorCode, noLockMessage, optionProblem, partMessage, shapeMessage, typingMessage, unclosedMessage } from '../src/mapper/problems.ts'
import type { PartProblem } from '../src/mapper/problems.ts'
import { PULL_MESSAGES } from '../src/pull/messages.ts'

interface Case {
  readonly files: { readonly [path: string]: string }
  readonly version: string
  readonly options: unknown
  // When set, the file is sent to transform after openProject.
  readonly transform?: { readonly fileName: string; readonly content: string }
}

// What TypeScript got back for one case: the result of openProject and (when asked) of transform, or the error object.
interface Outcome {
  readonly open: unknown
  readonly transform: unknown
}

interface Row {
  readonly name: string
  readonly cases: readonly Case[]
  // The failure message, or undefined when the outcomes are right.
  readonly check: (outcomes: readonly Outcome[]) => string | undefined
}

const CONFIG = '/p/tsconfig.json'
const DEFAULT_MAP = typeMapOf(DEFAULT_TYPES, NO_DB_TYPES)

function request(id: number, method: string, params: object): Uint8Array {
  return encodeFrame(JSON.stringify({ jsonrpc: '2.0', id, method, params }))
}

function exchange(c: Case): Outcome {
  const out: Uint8Array[] = []
  const files = new Map(Object.entries(c.files))
  const host: MapperHost = {
    readText: (path) => files.get(path),
    sha256: fakeSha256,
    write: (bytes) => { out.push(bytes) },
  }
  const mapper = new Mapper(host, c.version)
  mapper.feed(request(1, 'initialize', { protocolVersion: 1, positionEncodings: ['utf-16'] }))
  mapper.feed(request(2, 'openProject', { configFileName: CONFIG, projectHandle: 'h1', options: c.options, compilerOptions: {} }))
  if (c.transform !== undefined) {
    mapper.feed(request(3, 'transform', { fileName: c.transform.fileName, content: c.transform.content, projectHandle: 'h1' }))
  }
  mapper.feed(request(4, 'closeProject', { projectHandle: 'h1' }))
  const results: unknown[] = []
  for (const bytes of out) {
    for (const body of readFrames(bytes).bodies) results.push(get(body, 'result') ?? get(body, 'error'))
  }
  return { open: results[1], transform: results[2] }
}

// The member of an object value, or undefined when the value is no object.
function get(v: unknown, key: string): unknown {
  const o = asObject(v)
  return o === undefined ? undefined : field(o, key)
}

function identityOf(o: Outcome): string {
  return asString(get(o.open, 'configIdentity')) ?? 'no configIdentity'
}

const noSpans: readonly number[] = []
// An empty array where no type is declared (a want of expectJson): the build refuses a bare [] there (array:evolving).
const none: readonly string[] = []
const HASH_HOST = { sha256: fakeSha256 } // the host of exchange
const sqlite = { dialect: 'sqlite', schema: 'db/schema.sql', lock: 'sql.lock' }
const EMPTY_LOCK = '{"schemaHash":"","tables":{},"queries":{}}'
const base: Case = { files: { '/p/sql.lock': EMPTY_LOCK }, version: '1.0.0', options: sqlite }

function expectJson(what: string, got: unknown, want: unknown): string | undefined {
  const [g, w] = [JSON.stringify(got), JSON.stringify(want)]
  return g === w ? undefined : what + ': got ' + String(g) + ', want ' + w
}

// The tokens of sql as `kind(text)` words, or `unclosed <what>` when the text ends inside a form.
function show(sql: string, dialect: Dialect): string {
  const r = lex(sql, dialect)
  return r.kind === 'unclosed' ? 'unclosed ' + r.what : r.tokens.map((t) => t.kind + '(' + t.text + ')').join(' ')
}

// The tokens of sql, which must close every form (the rows that test unclosed forms use show).
function tokensOf(sql: string, dialect: Dialect): readonly Token[] {
  const r = lex(sql, dialect)
  return r.kind === 'ok' ? r.tokens : []
}

// Each finding as [message, the text of the file under it].
function found(sql: string, findings: readonly Finding[]): string[][] {
  return findings.map((f) => [f.message, sql.slice(f.at.start, f.at.start + f.at.length)])
}

function queryFile(sql: string) {
  return readQueryFile(tokensOf(sql, 'sqlite'))
}

// The text that the lock hash covers for the first statement of a query file.
function hashText(sql: string): string {
  return normalizedSql(queryFile(sql).statements[0]?.tokens ?? [])
}

// The outline of one statement as text: `[recursive ]with name(columns)={outline}, .. select [items] from tree`, a join as
// `(left [natural ]type right[ using])`, items and calls as written, or the message of the finding when it cannot be read.
function outline(sql: string): string {
  const text = (tokens: SelectItem): string => sql.slice(tokens[0]?.start ?? 0, (tokens[tokens.length - 1]?.start ?? 0) + (tokens[tokens.length - 1]?.text.length ?? 0)).replace(/\s+/g, ' ')
  const named = (alias: string | undefined): string => (alias === undefined ? '' : ' ' + alias)
  const tree = (t: FromTree | undefined): string => {
    if (t === undefined) return ''
    switch (t.kind) {
      case 'table': return (t.schema === undefined ? '' : t.schema + '.') + t.name + named(t.alias)
      case 'call': return (t.lateral ? 'lateral ' : '') + 'call' + named(t.alias)
      case 'subquery': return (t.lateral ? 'lateral ' : '') + 'sub{' + query(t.query) + '}' + named(t.alias)
      case 'join': return '(' + tree(t.left) + ' ' + (t.natural ? 'natural ' : '') + t.type + ' ' + tree(t.right) + (t.using ? ' using' : '') + ')'
    }
  }
  const body = (b: Body): string => {
    switch (b.kind) {
      case 'select': return b.arms.map((a) => 'select [' + a.items.map(text).join(' | ') + ']' + (a.from === undefined ? '' : ' from ' + tree(a.from))).join(' union ')
      case 'insert': case 'update': case 'delete': return b.kind
      case 'merge': return 'merge ' + tree(b.target) + ' using ' + tree(b.source) + ' [' + b.arms.map((a) => a.when + '(' + a.assignments.map((x) => (x.column ?? String(x.index)) + '=' + text(x.value)).join(',') + ')').join(' ') + ']'
    }
  }
  const query = (q: Query): string =>
    (q.recursive ? 'recursive ' : '') + (q.ctes.length === 0 ? '' : 'with ' + q.ctes.map((c) => c.name + (c.columns === undefined ? '' : '(' + c.columns.join(',') + ')') + '={' + query(c.query) + '}').join(', ') + ' ') + body(q.body)
  const r = readShape(tokensOf(sql, 'sqlite'))
  return r.kind === 'ok' ? query(r.query) : r.finding.message + ' @' + sql.slice(r.finding.at.start, r.finding.at.start + r.finding.at.length)
}

// The tables of a lock from text: `users(id:INTEGER!, bio:TEXT) posts(..)`, a `!` after a column is NOT NULL and a `=` is a default.
function tablesOf(spec: string): readonly LockTable[] {
  const tables: LockTable[] = []
  for (const m of spec.matchAll(/(\w+)\(([^)]*)\)/g)) {
    const columns = (m[2] ?? '').split(',').map((c) => c.trim()).map((c) => {
      const [name = '', type = ''] = c.replace(/[!=]/g, '').split(':')
      return { name, type, notNull: c.includes('!'), hasDefault: c.includes('='), origin: undefined }
    })
    tables.push({ name: m[1] ?? '', columns })
  }
  return tables
}

const TABLES = tablesOf('users(id:INTEGER!=, name:TEXT!, bio:TEXT) posts(id:INTEGER!=, author_id:INTEGER!, title:TEXT) a(x:INTEGER!) b(x:TEXT!) events(user_id:INTEGER!, at:TEXT!)')
const noSources: Sources = { tables: TABLES, ctes: new Map(), derived: () => [] }

// The scope of the first FROM clause of sql: its entries and the findings of its join tree.
function scopeOfSql(sql: string): { readonly scope: Scope; readonly findings: readonly Finding[] } {
  const r = readShape(tokensOf(sql, 'sqlite'))
  const body = r.kind === 'ok' ? r.query.body : undefined
  return scopeOf(body?.kind === 'select' ? body.arms[0]?.from : undefined, noSources)
}

// The entries as text: `alias(col, col?)` with `?` on a nullable column, or `alias{message}` for an opaque entry.
function scopeText(sql: string): string {
  const { scope, findings } = scopeOfSql(sql)
  const entries = scope.map((e) =>
    e.kind === 'opaque' ? e.alias + '{' + annotateMessage('col', 'x', e.why) + '}' : e.alias + '(' + e.cols.map((c) => c.name + (c.nullable ? '?' : '')).join(', ') + ')',
  )
  return [...entries, ...findings.map((f) => 'refused ' + f.message + ' @' + sql.slice(f.at.start, f.at.start + f.at.length))].join(' ')
}

// What a name resolves to in the first FROM clause of sql.
function resolved(sql: string, qualifier: string | undefined, name: string): string {
  const r = resolve(scopeOfSql(sql).scope, qualifier, name)
  switch (r.kind) {
    case 'found': return (r.col.nullable ? 'null ' : 'not null ') + JSON.stringify(r.col.base)
    case 'ambiguous': return 'ambiguous'
    case 'annotate': return annotateMessage('col', name, r.why)
  }
}

// The lock's output columns from text: `name[=table.column][:type]`, comma-separated: `id=users.id:int4, n:int8`.
function lockColsOf(spec: string): readonly LockColumn[] {
  return spec === '' ? [] : spec.split(',').map((part): LockColumn => {
    const [head = '', type] = part.trim().split(':')
    const [name = '', origin] = head.split('=')
    const [table = '', column = ''] = (origin ?? '').split('.')
    return { name, origin: origin === undefined ? undefined : { table, column }, type }
  })
}

function baseText(b: Base): string {
  return b.kind === 'column' ? 'S.' + b.table + "['" + b.column + "']" : b.text
}

// A JSON shape as text: `{key: value}`, `item[]`, `?` after a value that may be null, `unknown`.
function shapeText(s: JsonShape): string {
  switch (s.kind) {
    case 'unknown': return 'unknown'
    case 'value': return baseText(s.base) + (s.nullable ? '?' : '')
    case 'array': return shapeText(s.item) + '[]' + (s.nullable ? '?' : '')
    case 'object': return '{' + s.fields.map((f) => f.key + ': ' + shapeText(f.value)).join(', ') + '}' + (s.nullable ? '?' : '')
  }
}

// An output column's type as text: `annotate(kind)` where an annotation is needed, `json ..` for a JSON object or array, else its base type and a `?` for null.
function itemText(t: ItemType): string {
  return t.kind === 'annotate' ? 'annotate(' + t.why.kind + ')' : t.kind === 'json' ? 'json ' + shapeText(t.shape) : baseText(t.base) + (t.nullable ? '?' : '')
}

// The parameters of a statement as text: `name: type` joined by ` | `, `[]` for a list (`[] json` when SQLite binds it as
// JSON text), `?` for a null, `annotate(kind)` where an annotation is needed. `lock` gives the Postgres parameter types: `p:int4`.
function paramsText(sql: string, dialect: Dialect, lock: string): string {
  return typedStatement(sql, dialect, lock, '').params.map(paramText).join(' | ')
}

// `lock` gives the Postgres parameter types, `p:int4`. `forms` gives the lock columns of each form of a statement with
// flags: `0:id=users.id:int4|1:id=users.id:int4,next:int4` is the form with one flag false, then the form with it true.
function typedStatement(sql: string, dialect: Dialect, lock: string, forms: string, types: TypeMap = DEFAULT_MAP): StatementTyping {
  const params = lock === '' ? [] : lock.split(',').map((part) => {
    const [name = '', type = ''] = part.trim().split(':')
    return { name, type }
  })
  const tokens = tokensOf(sql, dialect)
  // With no forms given, the lock holds each form of the statement with no columns.
  const lockForms = forms === '' ? formsOf(tokens, readParts(dialect, tokens)).map((f): LockForm => ({ flags: f.values, columns: [] })) : forms.split('|').map((f): LockForm => {
    const [bits = '', columns = ''] = f.split(/:(.*)/s)
    return { flags: bits.split('').map((b) => b === '1'), columns: lockColsOf(columns) }
  })
  return typeStatement({ dialect, types, tables: TABLES }, tokens, { forms: lockForms, params })
}

function paramText(p: ParamOut): string {
  return p.name + (p.optional ? '?' : '') + ': ' + (p.type.kind === 'annotate' ? 'annotate(' + p.type.why.kind + ')' : baseText(p.type.base) + (p.type.list === 'scalar' ? '' : p.type.list === 'array' ? '[]' : '[] json') + (p.type.nullable ? '?' : ''))
}

// The output columns of a statement, of its first form when its forms give different rows.
function firstRow(t: StatementTyping): readonly OutCol[] {
  return t.rows.kind === 'one' ? t.rows.cols : (t.rows.forms[0]?.cols ?? [])
}

function rowText(cols: readonly OutCol[]): string {
  return cols.map((c) => c.name + ': ' + itemText(c.type)).join(' | ')
}

function findingsText(sql: string, findings: readonly Finding[]): string[] {
  return findings.map((f) => 'refused ' + f.message + ' @' + sql.slice(f.at.start, f.at.start + f.at.length))
}

// The parameters of a typed statement (`p?:` for one that may be left out), then `refused message @text` for each finding, joined by ` | `.
function restText(sql: string, t: StatementTyping): string {
  return [...t.params.map(paramText), ...findingsText(sql, t.findings)].join(' | ')
}

function marked(sql: string, dialect: Dialect, lock: string): string {
  return restText(sql, typedStatement(sql, dialect, lock, ''))
}

// A statement with flags and sorts as sections joined by ` ; `: `flags a,b`, `sort p a|b`, the row (`one{..}` when every form gives it, else
// `a=0,b=1{..}` for each form), then what `marked` shows.
function flagged(sql: string, dialect: Dialect, lock: string, forms: string): string {
  const t = typedStatement(sql, dialect, lock, forms)
  const flags = [...t.flags.length === 0 ? [] : ['flags ' + t.flags.map((f) => f.name).join(',')], ...t.sorts.map((x) => 'sort ' + x.name + ' ' + x.choices.join('|'))]
  const row = t.rows.kind === 'one' ? ['one{' + rowText(t.rows.cols) + '}'] : t.rows.forms.map((f) => t.flags.map((x, i) => x.name + '=' + (f.values[i] === true ? '1' : '0')).join(',') + '{' + rowText(f.cols) + '}')
  return [...flags, ...row, restText(sql, t)].filter((x) => x !== '').join(' ; ')
}

// How many forms the row of a statement has: 1 when every form gives the same row.
function formCount(sql: string): number {
  const t = typedStatement(sql, 'sqlite', '', '')
  return t.rows.kind === 'one' ? 1 : t.rows.forms.length
}

// The typing of a statement as text: `name: type` joined by ` | ` (`S.t['c']` is a table column, `?` marks a null),
// `annotate(kind)` where an annotation is needed, then `refused message @text` for each finding.
function typing(sql: string, dialect: Dialect, lock: string): string {
  const r = readShape(tokensOf(sql, dialect))
  if (r.kind === 'bad') return 'no outline'
  const t = typeQuery({ dialect, types: DEFAULT_MAP, tables: TABLES }, r.query, lockColsOf(lock), new Map())
  return [...t.cols.map((c) => c.name + ': ' + itemText(c.type)), ...t.findings.map((f) => 'refused ' + f.message + ' @' + sql.slice(f.at.start, f.at.start + f.at.length))].join(' | ')
}

// What `marked` shows for a part finding: the message of the problem over the text of the file under it.
function refused(problem: PartProblem, text: string): string {
  return 'refused ' + partMessage(problem) + ' @' + text
}

// A lock file text for a project whose schema.sql is `schema`: its hash as the mapper computes it, the tables from
// `tablesOf` text, no statements.
function lockOf(schema: string, dialect: Dialect, tables: string, queries: object = {}, types: object = {}): string {
  const byName: { [name: string]: LockTableColumn[] } = {}
  for (const t of tablesOf(tables)) byName[t.name] = [...t.columns]
  return JSON.stringify({ schemaHash: sqlHash(HASH_HOST, tokensOf(schema, dialect)), tables: byName, queries, types })
}

// The case that sends the query file `sql` at `fileName` (under /p) to transform, with the lock of SCHEMA_USERS and
// `entries`: the lock key of a statement, its index in the file, and the rest of its lock entry (its hash is added).
function queryCase(sql: string, fileName: string, entries: readonly (readonly [string, number, { readonly columns?: readonly object[]; readonly forms?: readonly object[] }])[], options: unknown = sqlite): Case {
  const statements = queryFile(sql).statements
  const queries: { [key: string]: object } = {}
  for (const [key, at, rest] of entries) queries[key] = { hash: sqlHash(HASH_HOST, statements[at]?.tokens ?? []), columns: rest.columns, forms: rest.forms }
  return { ...base, options, files: { '/p/sql.lock': lockOf(SCHEMA_USERS, 'sqlite', USERS, queries) }, transform: { fileName, content: sql } }
}

const Q_BY_EMAIL = '-- @one\nSELECT id, name FROM users WHERE email = :email\n'
const Q_CHANGED = Q_BY_EMAIL.replace('SELECT id', 'SELECT bio') // the test host's hash keeps the first 16 characters, so the edit is near the start
const Q_SPANS = '-- @one\n-- @col n: number\n-- @param id: number\nSELECT u.id, count(*) AS n FROM users u WHERE u.id = :id\n'
const SCHEMA_BIO = "CREATE TABLE users (\n  bio TEXT -- @type Bio check isBio from '../src/bio.ts'\n);\n"
const Q_BIO = '-- @name bioOf\nSELECT bio FROM users WHERE bio = :bio\n'
const SCHEMA_LABELS = "CREATE TABLE users (\n  id INTEGER PRIMARY KEY, -- @type boolean\n  email TEXT NOT NULL, -- @type 'a' | 'b'\n  name TEXT NOT NULL,\n  bio TEXT\n);\n"
const Q_LABELS = "-- @one\n-- @col n: 'x' | 'y' | null\nSELECT id, email, name AS n FROM users WHERE id = :id\n"
const Q_HIDES = "-- @import { UserId, Bio } from './ids.ts'\n-- @param id: UserId\n-- @col id: UserId\n-- @col bio: Bio | null\nSELECT id, bio FROM users WHERE id = :id\n"
const Q_BIO_ANNOTATION = "-- @import { Bio } from './ids.ts'\n-- @col bio: Bio | null\nSELECT bio FROM users\n"
const Q_FLAG = 'SELECT id /*on :names*/ , name /*end*/ FROM users ORDER BY /*sort :order newest = id DESC | name = name*/ id DESC /*end*/\n'
const Q_ANNOTATIONS = '-- @one\n-- @param mail: string\n-- @col titel: string\nDELETE FROM users WHERE id = :id RETURNING id\n'
const Q_EXEC = '-- @name purge\nDELETE FROM users WHERE id = :id\n-- @name gone\nDELETE FROM users WHERE id = :id RETURNING id\n-- @name keep\n-- @many\nDELETE FROM users WHERE id = :id\n'
const Q_BAD = '-- @param id: number\n-- @col n: number\nSELECT 1 FROM a LEFT JOIN b JOIN c ON b.x = c.x ON a.x = b.x\n'
const Q_FITS = '-- @name Fits\nSELECT 1\n'
const Q_NAMED = '-- @name first\nSELECT 1\n-- @name aB\nSELECT 2\n'

// The lines of the module that transform returned, and its Problems as [message, the text of the file under it].
function lines(o: Outcome | undefined): string[] {
  return (asString(get(o?.transform, 'text')) ?? 'no text').split('\n')
}

// A file that cannot be typed: its Problems and the names of its exported functions.
function unreadable(o: Outcome | undefined, source: string): readonly [string[][], string[]] {
  return [problems(o, source), lines(o).filter((l) => l.startsWith('export declare function ')).map((l) => l.slice(24, l.indexOf('(')))]
}

// The numbers of one mapping of the transform answer (a JSON array of numbers); a value that is not a number reads as 0.
function numbersOf(m: unknown): number[] {
  const out: number[] = []
  if (Array.isArray(m)) for (const n of m) out.push(typeof n === 'number' ? n : 0)
  return out
}

function problems(o: Outcome | undefined, source: string): string[][] {
  const text = asString(get(o?.transform, 'text')) ?? ''
  const maps = get(o?.transform, 'mappings')
  const out: string[][] = []
  for (const m of Array.isArray(maps) ? maps : []) {
    const [vs = 0, vl = 0, os = 0, ol = 0] = numbersOf(m)
    const span = text.slice(vs, vs + vl)
    if (span.startsWith('export type _problem')) out.push([String(JSON.parse(span.slice(span.indexOf('Problem<') + 8, -1))), source.slice(os, os + ol)])
  }
  return out
}

// A module that transform returned: its text, then each span as `verbatim|atom "virtual text" <- "original text"`.
function view(out: unknown, source: string): string {
  const text = asString(get(out, 'text')) ?? 'no text'
  const maps = get(out, 'mappings')
  const lines: string[] = []
  if (Array.isArray(maps)) {
    for (const m of maps) {
      const [vs = 0, vl = 0, os = 0, ol = 0, kind = 0] = numbersOf(m)
      lines.push((kind === 0 ? 'verbatim ' : 'atom ') + JSON.stringify(text.slice(vs, vs + vl)) + ' <- ' + JSON.stringify(source.slice(os, os + ol)))
    }
  }
  return text + lines.join('\n')
}

// The case that sends `schema` to transform as the schema file of a project with these lock tables and options.
function schemaCase(schema: string, tables: string, options: unknown, types: object = {}): Case {
  const dialect = asString(get(options, 'dialect')) === 'postgres' ? 'postgres' : 'sqlite'
  return { ...base, options, files: { '/p/sql.lock': lockOf(schema, dialect, tables, {}, types) }, transform: { fileName: '/p/db/schema.sql', content: schema } }
}

// The Params and Row interface of the first statement of sql, over the users and posts tables, as the emitter writes them
// into a query module: the module text, then each Problem that the interfaces did not write inline.
function interfaces(sql: string, dialect: Dialect, lock: string, forms: string): string {
  const file = queryFile(sql)
  const st = file.statements[0]
  if (st === undefined) return 'no statement'
  const t = typedStatement(sql, dialect, lock, forms)
  const ctx = emitCtx({ dialect, types: DEFAULT_MAP, tables: TABLES }, [])
  const m = new VirtualModule(sql, "'../db/schema.sql'")
  const problems: Finding[] = []
  importLines(m, file.imports)
  paramsInterface(ctx, m, 'QParams', t.params, t.flags, t.sorts, st.params, problems)
  rowInterface(ctx, m, 'QRow', firstRow(t), st.cols, problems)
  return m.output().text + problems.map((f) => 'problem ' + f.message + ' @' + sql.slice(f.at.start, f.at.start + f.at.length)).join('\n')
}

const SCHEMA_CHECK_INT = "CREATE TABLE t (\n  a INTEGER, -- @type Settings check isSettings from './settings.ts'\n  b TEXT -- @type Settings check isSettings from './settings.ts'\n);\n"
const PG_OPTIONS = { dialect: 'postgres', schema: 'db/schema.sql', lock: 'sql.lock' }
const SCHEMA_USERS = "CREATE TABLE users (\n  id    INTEGER PRIMARY KEY, -- @type UserId from '../src/ids.ts'\n  email TEXT NOT NULL,       -- @type Email from '../src/ids.ts'\n  name  TEXT NOT NULL,\n  bio   TEXT\n) STRICT;\n"
const USERS = 'users(id:INTEGER!=, email:TEXT!, name:TEXT!, bio:TEXT)'

const PROBLEM_HEAD = "import type { Problem } from '@exprtlabs/hyper-sql/check'\n"

// The module of Problems that transform must return: [message, original start, original length] for each.
function problemsModule(problems: readonly (readonly [string, number, number])[]): unknown {
  let text = PROBLEM_HEAD
  const mappings: number[][] = []
  problems.forEach(([message, start, length], i) => {
    const alias = 'export type _problem' + String(i) + ' = Problem<' + JSON.stringify(message) + '>'
    mappings.push([text.length, alias.length, start, length, 1])
    text += alias + '\n'
  })
  return { text: text + 'export {}\n', extension: '.ts', mappings }
}

// The case that sends the query file `sql` at `fileName` to transform with the lock of a Postgres project (SCHEMA_PG): the lock key of a statement, its
// index in the file, and its columns and params.
const SCHEMA_PG = 'CREATE TABLE users (id bigint PRIMARY KEY, name text, tags text[]);\n'
function pgCase(sql: string, fileName: string, entries: readonly (readonly [string, number, { readonly columns?: readonly object[]; readonly forms?: readonly object[]; readonly params: readonly object[] }])[]): Case {
  const statements = readQueryFile(tokensOf(sql, 'postgres')).statements
  const queries: { [key: string]: object } = {}
  for (const [key, at, rest] of entries) queries[key] = { hash: sqlHash(HASH_HOST, statements[at]?.tokens ?? []), columns: rest.columns, forms: rest.forms, params: rest.params }
  const lock = lockOf(SCHEMA_PG, 'postgres', 'users(id:int8!, name:text, tags:_text)', queries, { _text: { array: 'text' }, _jsonb: { array: 'jsonb' } })
  return { ...base, options: PG_OPTIONS, files: { '/p/sql.lock': lock, '/p/db/schema.sql': SCHEMA_PG }, transform: { fileName, content: sql } }
}
const PG_ID = { name: 'id', table: 'users', column: 'id', type: 'int8' }
const PG_TAGS = { name: 'tags', table: 'users', column: 'tags', type: '_text' }
const PG_NAME = { name: 'name', table: 'users', column: 'name', type: 'text' }
const Q_PG = '-- @name rename\nUPDATE users SET name = :name WHERE id = :id\n-- @name byId\n-- @one\nSELECT id, name FROM users WHERE id = :id\n-- @name some\nSELECT id /*on :names*/ , name /*end*/ FROM users\n'
const Q_PG_TAGS = '-- @name tagsOf\nSELECT id, tags, to_jsonb(tags) AS docs FROM users WHERE tags = :tags AND to_jsonb(tags) <> ANY(:docs::jsonb[])\n'
const Q_PG_ARRAYS = '-- @name plain\nSELECT tags FROM users\n-- @name narrowed\n-- @col tags: string[] | null\nSELECT tags FROM users\n-- @name listed\n-- @col tags: (string | null)[] | null\nSELECT tags FROM users\n-- @name frozen\n-- @col tags: readonly string[] | null\nSELECT tags FROM users\n'

export const rows: readonly Row[] = [
  {
    name: 'a bad option gives optionDiagnostics, one for each wrong option, and still an identity',
    cases: [{ ...base, options: { dialect: 'oracle', schema: 3, color: 'red', sqliteStrict: 'no', columnCase: 'snake', types: { int8: 'text' } } }],
    check: ([o]) =>
      expectJson('optionDiagnostics', get(o?.open, 'optionDiagnostics'), [
        optionProblem('dialect', ['dialect']),
        optionProblem('schema', ['schema']),
        optionProblem('types', ['types']),
        optionProblem('sqliteStrict', ['sqliteStrict']),
        optionProblem('columnCase', ['columnCase']),
        optionProblem('unknown', ['color']),
      ]) ?? (asString(get(o?.open, 'configIdentity')) === undefined ? 'no configIdentity' : undefined),
  },
  {
    name: 'configIdentity changes with the lock text, the text of schema.sql, the version or an option, and with nothing else',
    cases: [
      base,
      { ...base },
      { ...base, files: { '/p/sql.lock': '{"a":1}' } },
      { ...base, files: { '/p/db/schema.sql': 'CREATE TABLE t (a TEXT);' } },
      { ...base, version: '1.0.1' },
      { ...base, options: { ...sqlite, schema: 'db/other.sql' } },
    ],
    check: (os) => {
      const ids = os.map(identityOf)
      if (ids[0] !== ids[1]) return 'the same project gave two identities'
      for (let i = 2; i < ids.length; i++) if (ids[i] === ids[0]) return 'case ' + String(i) + ' kept the identity of case 0'
      return new Set(ids).size === 5 ? undefined : 'two changed cases share one identity'
    },
  },
  {
    name: 'no lock gives one Problem over line 1 and watches the lock path',
    cases: [{ ...base, files: {}, transform: { fileName: '/p/q.sql', content: 'SELECT 1\nFROM t\n' } }],
    check: ([o]) => {
      return expectJson('transform', unreadable(o, 'SELECT 1\nFROM t\n'), [[[noLockMessage('sql.lock'), 'SELECT 1']], ['q']]) ?? expectJson('openProject', o?.open, {
        configIdentity: sha256Hex(HASH_HOST, JSON.stringify([null, null, '1.0.0', sqlite])),
        watchedFiles: ['/p/sql.lock'],
      })
    },
  },
  {
    name: 'quoted names: "x" in both dialects, [x] and `x` only in SQLite (Postgres reads [ as a bracket)',
    cases: [],
    check: () =>
      expectJson('sqlite', show('"a b" [c d] `e` "x""y"', 'sqlite'), 'quoted("a b") quoted([c d]) quoted(`e`) quoted("x""y")') ??
      expectJson('postgres', show('"a b" [c d] `e`', 'postgres'), 'quoted("a b") open([) word(c) word(d) close(]) punct(`) word(e) punct(`)'),
  },
  {
    name: 'strings: a doubled quote stays in the string; E strings with a backslash and $tag$ strings are Postgres strings',
    cases: [],
    check: () =>
      expectJson('sqlite', show("'it''s' E'a'", 'sqlite'), "string('it''s') word(E) string('a')") ??
      expectJson('postgres', show("E'a\\'b' $q$it's $$ x$q$ $$a$$ $1", 'postgres'), "string(E'a\\'b') string($q$it's $$ x$q$) string($$a$$) punct($) number(1)"),
  },
  {
    name: 'comments: -- ends at the line break, /* */ nests in Postgres and ends at the first */ in SQLite',
    cases: [],
    check: () =>
      expectJson('line', show("'a--b' x -- c d\ny", 'sqlite'), "string('a--b') word(x) lineComment(-- c d) word(y)") ??
      expectJson('postgres', show('/* a /* b */ c */ x', 'postgres'), 'blockComment(/* a /* b */ c */) word(x)') ??
      expectJson('sqlite', show('/* a /* b */ c */', 'sqlite'), 'blockComment(/* a /* b */) word(c) punct(*) punct(/)'),
  },
  {
    name: 'x::int is a cast and a[1:n] is a slice: neither holds a parameter',
    cases: [],
    check: () =>
      expectJson('cast', show('x::int :p::int', 'postgres'), 'word(x) punct(::) word(int) param(:p) punct(::) word(int)') ??
      expectJson('slice', show('a[1:n] a[:lo:hi]', 'postgres'), 'word(a) open([) number(1) punct(:) word(n) close(]) word(a) open([) punct(:) word(lo) punct(:) word(hi) close(])'),
  },
  {
    name: 'inside ARRAY[..] a :name is a parameter; inside any other [..] it is a slice',
    cases: [],
    check: () =>
      expectJson('array', show('ANY(array[:a, :b])', 'postgres'), 'word(ANY) open(() word(array) open([) param(:a) punct(,) param(:b) close(]) close())') ??
      expectJson('slice', show('a[:lo:hi] ARRAY[a[1:n], :p]', 'postgres'), 'word(a) open([) punct(:) word(lo) punct(:) word(hi) close(]) word(ARRAY) open([) word(a) open([) number(1) punct(:) word(n) close(]) punct(,) param(:p) close(])'),
  },
  {
    name: ':name is a parameter after an operator and inside a call, in both dialects',
    cases: [],
    check: () =>
      expectJson('sqlite', show('a>=:since AND f(:p_1)', 'sqlite'), 'word(a) punct(>=) param(:since) word(AND) word(f) open(() param(:p_1) close())') ??
      expectJson('postgres', show('a=:x', 'postgres'), 'word(a) punct(=) param(:x)'),
  },
  {
    name: 'numbers are one token: 1.5, .5, 1e-3, 0x1F; t1.c is a name, a dot and a name',
    cases: [],
    check: () => expectJson('numbers', show('1 1.5 .5 1e-3 0x1F t1.c', 'sqlite'), 'number(1) number(1.5) number(.5) number(1e-3) number(0x1F) word(t1) punct(.) word(c)'),
  },
  {
    name: 'two-character operators are one token',
    cases: [],
    check: () => expectJson('operators', show("a<>b||c->>'k'!=d", 'sqlite'), "word(a) punct(<>) word(b) punct(||) word(c) punct(->>) string('k') punct(!=) word(d)"),
  },
  {
    name: 'the dynamic marks are marks; other block comments are not',
    cases: [],
    check: () =>
      expectJson('marks', show('/*if :p*/ /*end*/ /* end of list */ /*sort :o a = b*/ /*on :f*/ /*off :f*/', 'sqlite'), 'mark(/*if :p*/) mark(/*end*/) blockComment(/* end of list */) mark(/*sort :o a = b*/) mark(/*on :f*/) mark(/*off :f*/)'),
  },
  {
    name: 'a string, quoted name or comment that never closes gives one Problem at its opening and an empty module',
    cases: [
      { ...base, transform: { fileName: '/p/q.sql', content: "SELECT 'abc\nFROM t" } },
      { ...base, transform: { fileName: '/p/q.sql', content: 'SELECT [abc' } },
      { ...base, options: { ...sqlite, dialect: 'postgres' }, transform: { fileName: '/p/q.sql', content: 'SELECT 1 /* a /* b */' } },
      { ...base, options: { ...sqlite, dialect: 'postgres' }, transform: { fileName: '/p/q.sql', content: "SELECT $tag$abc$tag" } },
    ],
    check: (os) =>
      expectJson('string', unreadable(os[0], "SELECT 'abc\nFROM t"), [[[unclosedMessage('string', "'"), "'"]], ['q']]) ??
      expectJson('quoted name', unreadable(os[1], 'SELECT [abc'), [[[unclosedMessage('quoted name', ']'), '[']], ['q']]) ??
      expectJson('comment', unreadable(os[2], 'SELECT 1 /* a /* b */'), [[[unclosedMessage('comment', '*/'), '/*']], ['q']]) ??
      expectJson('dollar string', unreadable(os[3], 'SELECT $tag$abc$tag'), [[[unclosedMessage('string', '$tag$'), '$tag$']], ['q']]),
  },
  {
    name: 'an unknown annotation tag is a Problem at the annotation; so is an annotation of the other kind of file',
    cases: [],
    check: () => {
      const q = '-- @colm x: T\n-- @type T\n-- @constructor\nSELECT 1\n'
      const s = 'CREATE TABLE t (\n  a INT -- @one\n)\n'
      return expectJson('query', found(q, queryFile(q).findings), [
        [annotationMessage({ kind: 'unknownTag', tag: 'colm' }), '-- @colm x: T'],
        [annotationMessage({ kind: 'unknownTag', tag: 'type' }), '-- @type T'],
        [annotationMessage({ kind: 'unknownTag', tag: 'constructor' }), '-- @constructor'],
      ]) ??
        expectJson('schema', found(s, readSchemaFile(s, tokensOf(s, 'sqlite')).findings), [[annotationMessage({ kind: 'unknownTag', tag: 'one' }), '-- @one']])
    },
  },
  {
    name: 'an annotation that is not written as its usage line says is a Problem at the annotation',
    cases: [],
    check: () => {
      const q = '-- @name\n-- @name 1x\n-- @one two\n-- @param mail\n-- @col x:\n-- @import\nSELECT 1\n'
      return expectJson('forms', found(q, queryFile(q).findings), [
        [annotationMessage({ kind: 'form', usage: '-- @name x' }), '-- @name'],
        [annotationMessage({ kind: 'form', usage: '-- @name x' }), '-- @name 1x'],
        [annotationMessage({ kind: 'form', usage: '-- @one' }), '-- @one two'],
        [annotationMessage({ kind: 'form', usage: '-- @param name: T' }), '-- @param mail'],
        [annotationMessage({ kind: 'form', usage: '-- @col name: T' }), '-- @col x:'],
        [annotationMessage({ kind: 'form', usage: "-- @import { A } from './x.ts'" }), '-- @import'],
      ])
    },
  },
  {
    name: 'a second result annotation is a Problem; the next statement may have its own',
    cases: [],
    check: () => {
      const q = '-- @name a\n-- @one\n-- @exec\nSELECT 1\n-- @name b\n-- @many\nSELECT 2\n-- @name c\n-- @one\n-- @one\nSELECT 3\n'
      const second = annotationMessage({ kind: 'secondResult' })
      return expectJson('second', found(q, queryFile(q).findings), [[second, '-- @exec'], [second, '-- @one']])
    },
  },
  {
    name: 'a second statement named x in one file is a Problem at its @name',
    cases: [],
    check: () => {
      const q = '-- @name x\nSELECT 1\n-- @name y\nSELECT 2\n-- @name x\nSELECT 3\n'
      const f = queryFile(q)
      return expectJson('findings', found(q, f.findings), [[annotationMessage({ kind: 'secondName', name: 'x' }), '-- @name x']]) ?? expectJson('statements', f.statements.length, 3)
    },
  },
  {
    name: 'a statement annotation before the first @name is a Problem, and so is SQL there; @import may stand there',
    cases: [],
    check: () => {
      const q = "-- @import { A } from './a.ts'\n-- @one\n-- @col a: A\nSELECT 1\n-- @name x\nSELECT 2\n"
      const f = queryFile(q)
      const before = annotationMessage({ kind: 'beforeName' })
      return expectJson('findings', found(q, f.findings), [
        [before, '-- @one'],
        [before, '-- @col a: A'],
        [annotationMessage({ kind: 'sqlBeforeName' }), 'SELECT'],
      ]) ?? expectJson('imports', f.imports.length, 1) ?? expectJson('statements', f.statements.map((s) => s.name?.name), ['x'])
    },
  },
  {
    name: 'a mark before the first @name is SQL there, as a word is',
    cases: [],
    check: () => {
      const q = '/*if :p*/ -- plain\n-- @name x\nSELECT 1\n'
      return expectJson('findings', found(q, queryFile(q).findings), [[annotationMessage({ kind: 'sqlBeforeName' }), '/*if :p*/']])
    },
  },
  {
    name: 'a second annotation for one column or one parameter is a Problem; a column and a parameter may share a name',
    cases: [],
    check: () => {
      const q = '-- @col a: T\n-- @col a: U\n-- @param p: T\n-- @param p: U\n-- @col p: T\nSELECT 1\n'
      return expectJson('findings', found(q, queryFile(q).findings), [
        [annotationMessage({ kind: 'secondDeclare', target: 'col', name: 'a' }), '-- @col a: U'],
        [annotationMessage({ kind: 'secondDeclare', target: 'param', name: 'p' }), '-- @param p: U'],
      ])
    },
  },
  {
    name: 'a statement keeps its name, result, parameter and column annotations, with the type text at its place',
    cases: [],
    check: () => {
      const q = '-- @name findTasks\n-- @one\n-- @param label: string | null\n-- @col id: number\nSELECT 1\n-- @name other\nSELECT 2\n'
      const f = queryFile(q)
      const show = (st: Statement): string =>
        'name=' + (st.name?.name ?? '-') + ' result=' + (st.result?.result ?? '-') +
        ' params=' + st.params.map((d) => q.slice(d.type.start, d.type.start + d.type.length)).join(',') + ' cols=' + st.cols.map((d) => d.name).join(',')
      const plain = queryFile('-- @many\nSELECT 1\n').statements.map(show)
      return expectJson('named', f.statements.map(show), ['name=findTasks result=one params=string | null cols=id', 'name=other result=- params= cols=']) ?? expectJson('no @name', plain, ['name=- result=many params= cols='])
    },
  },
  {
    name: 'a @type annotation on no column is a Problem; each other @type belongs to the column that starts on its line',
    cases: [],
    check: () => {
      const s = "CREATE TABLE users (\n  id    INTEGER PRIMARY KEY, -- @type UserId from '../src/ids.ts'\n  email TEXT NOT NULL,       -- @type Email\n  PRIMARY KEY (id),          -- @type X\n  -- @type Y\n  name  TEXT NOT NULL\n) STRICT;\n-- @type Z\n"
      const r = readSchemaFile(s, tokensOf(s, 'sqlite'))
      const noColumn = annotationMessage({ kind: 'typeNoColumn' })
      return expectJson('types', r.types.map((t) => [t.table, t.column, s.slice(t.annotation.type.start, t.annotation.type.start + t.annotation.type.length) + (t.annotation.from === undefined ? '' : ' from ' + s.slice(t.annotation.from.start, t.annotation.from.start + t.annotation.from.length))]), [['users', 'id', "UserId from '../src/ids.ts'"], ['users', 'email', 'Email']]) ??
        expectJson('findings', found(s, r.findings), [[noColumn, '-- @type X'], [noColumn, '-- @type Y'], [noColumn, '-- @type Z']])
    },
  },
  {
    name: 'a view column is a name of the view column list, a column of its select list, or an AS name; a @type annotation belongs to the one that starts on its line',
    cases: [],
    check: () => {
      const s = 'CREATE VIEW v AS SELECT id, -- @type UserId\n  upper(name) AS shout, -- @type Shout\n  u.email -- @type Email\nFROM users u;\nCREATE OR REPLACE VIEW w (a, b) AS SELECT 1, 2;\n-- @type X\nCREATE MATERIALIZED VIEW m AS SELECT upper(name) FROM users; -- @type Y\n'
      const r = readSchemaFile(s, tokensOf(s, 'postgres'))
      const noColumn = annotationMessage({ kind: 'typeNoColumn' })
      return expectJson('columns', r.columns.map((c) => c.table + '.' + c.column), ['v.id', 'v.shout', 'v.email', 'w.a', 'w.b']) ??
        expectJson('types', r.types.map((t) => t.table + '.' + t.column), ['v.id', 'v.shout', 'v.email']) ??
        expectJson('findings', found(s, r.findings), [[noColumn, '-- @type X'], [noColumn, '-- @type Y']])
    },
  },
  {
    name: 'a @type annotation with check names the type, the function and the module; the module imports both and tsc checks that the function proves the type; a check form that is cut short is a Problem',
    cases: [schemaCase("CREATE TABLE t (\n  s jsonb -- @type Settings check isSettings from './settings.ts'\n);\n", 't(s:jsonb)', PG_OPTIONS)],
    check: ([o]) => {
      const bad = "CREATE TABLE t (\n  a jsonb, -- @type Settings check from './s.ts'\n  b jsonb, -- @type Settings check isSettings\n  c jsonb -- @type Settings check isSettings from\n);\n"
      const usage = annotationMessage({ kind: 'form', usage: "-- @type UserId from '../src/ids.ts', or -- @type Settings check isSettings from './settings.ts'" })
      return expectJson('module', view(o?.transform, "CREATE TABLE t (\n  s jsonb -- @type Settings check isSettings from './settings.ts'\n);\n").split('\n').slice(0, 9), [
        "import type { Fits, Guards } from '@exprtlabs/hyper-sql/check'",
        "import type { Settings } from './settings.ts'",
        "import type { isSettings } from './settings.ts'",
        'export interface T {',
        '  s: Fits<Settings, unknown> | null',
        '}',
        'export type _guard0 = Guards<typeof isSettings, Settings>',
        'export {}',
        'verbatim "Settings" <- "Settings"',
      ]) ?? expectJson('bad', found(bad, readSchemaFile(bad, tokensOf(bad, 'postgres')).findings), [[usage, "-- @type Settings check from './s.ts'"], [usage, '-- @type Settings check isSettings'], [usage, '-- @type Settings check isSettings from']])
    },
  },
  {
    name: 'the check form on a column that holds no JSON text (not TEXT in SQLite) is a Problem at its annotation',
    cases: [schemaCase(SCHEMA_CHECK_INT, 't(a:INTEGER, b:TEXT)', sqlite)],
    check: ([o]) => expectJson('problems', problems(o, SCHEMA_CHECK_INT), [[annotationMessage({ kind: 'checkColumn', table: 't', column: 'a', type: 'INTEGER' }), "-- @type Settings check isSettings from './settings.ts'"]]),
  },
  {
    name: 'an annotations-only edit keeps the hash text; a changed sort choice or SQL word changes it',
    cases: [],
    check: () => {
      const sort = 'ORDER BY /*sort :o a = x | b = y*/ x /*end*/'
      const base = '-- @name q\n-- @one\nSELECT a, b -- plain\n  FROM t /* c */\n' + sort + '\n'
      const annotations = '-- @name q\n-- @many\n-- @col a: T\n\n\nSELECT\ta, b FROM\n  t\n' + sort + '\n-- @param z: U\n'
      return expectJson('base', hashText(base), 'SELECT a, b FROM t ' + sort) ??
        expectJson('annotations', hashText(annotations), hashText(base)) ??
        (hashText(base.replace('b = y', 'b = z')) === hashText(base) ? 'a changed sort choice kept the hash' : undefined) ??
        (hashText(base.replace('FROM t', 'FROM u')) === hashText(base) ? 'a changed table kept the hash' : undefined)
    },
  },
  {
    name: 'a lock hash that differs from the text gives one stale error at line 1',
    cases: [],
    check: () => {
      const text = 'CREATE TABLE t (a INT);\nmore\n'
      const stale = { at: { start: 0, length: 23 }, message: STALE_MESSAGE }
      return expectJson('differs', staleFinding(text, 'aaaa', 'bbbb'), stale) ?? expectJson('not in the lock', staleFinding(text, undefined, 'bbbb'), stale) ?? (staleFinding(text, 'bbbb', 'bbbb') === undefined ? undefined : 'the same hash gave a stale error')
    },
  },
  {
    name: 'an annotation finding reaches TypeScript as a Problem over the annotation, in a query file and in schema.sql',
    cases: [
      { ...base, transform: { fileName: '/p/q.sql', content: '-- @colm x: T\nSELECT 1\n' } },
      schemaCase('CREATE TABLE t (a INT);\n-- @type Z\n', '', sqlite),
    ],
    check: (os) => {
      const unknownColm = annotationMessage({ kind: 'unknownTag', tag: 'colm' })
      return expectJson('query', problems(os[0], '-- @colm x: T\nSELECT 1\n').filter((p) => p[0] === unknownColm), [[unknownColm, '-- @colm x: T']]) ??
        expectJson('schema', os[1]?.transform, problemsModule([[annotationMessage({ kind: 'typeNoColumn' }), 24, 10]]))
    },
  },
  {
    name: 'the statement kind is the first word after the WITH list: WITH ins AS (INSERT ..) SELECT .. is a SELECT',
    cases: [],
    check: () =>
      expectJson('select', outline('WITH ins AS (INSERT INTO t (a) VALUES (1) RETURNING id) SELECT id FROM ins'), 'with ins={insert} select [id] from ins') ??
      expectJson('dml', outline('WITH d AS (DELETE FROM t RETURNING *) INSERT INTO u SELECT * FROM d'), 'with d={delete} insert') ??
      expectJson('update', outline('UPDATE t SET a = 1'), 'update'),
  },
  {
    name: 'a MERGE is read as target, source and WHEN arms; an arm\'s SET items and INSERT values are its assignments, and a CASE WHEN inside an arm is not an arm',
    cases: [],
    check: () =>
      expectJson('arms', outline("MERGE INTO users u USING (SELECT id FROM posts) AS s ON u.id = s.id WHEN MATCHED AND s.id > 0 THEN UPDATE SET name = CASE WHEN s.id = 1 THEN :a ELSE :b END, bio = :c WHEN NOT MATCHED THEN INSERT (id, name) VALUES (s.id, :d) WHEN NOT MATCHED BY TARGET THEN INSERT DEFAULT VALUES WHEN NOT MATCHED BY SOURCE THEN DELETE WHEN MATCHED THEN DO NOTHING RETURNING merge_action()"),
        "merge users u using sub{select [id] from posts} s [matched(name=CASE WHEN s.id = 1 THEN :a ELSE :b END,bio=:c) notMatchedByTarget(id=s.id,name=:d) notMatchedByTarget() notMatchedBySource() matched()]") ??
      expectJson('table source', outline('WITH x AS (SELECT 1) MERGE INTO users USING posts p ON true WHEN NOT MATCHED THEN INSERT VALUES (p.id, :n, NULL)'), 'with x={select [1]} merge users using posts p [notMatchedByTarget(0=p.id,1=:n,2=NULL)]') ??
      expectJson('no arm', outline('MERGE INTO users USING posts ON true'), shapeMessage({ kind: 'merge' }) + ' @ON') ??
      expectJson('no using', outline('MERGE INTO users WHEN MATCHED THEN DELETE'), shapeMessage({ kind: 'merge' }) + ' @WHEN') ??
      expectJson('no then', outline('MERGE INTO users USING posts ON true WHEN MATCHED DELETE'), shapeMessage({ kind: 'merge' }) + ' @DELETE'),
  },
  {
    name: 'each CTE has its name and column list; RECURSIVE and MATERIALIZED are read',
    cases: [],
    check: () =>
      expectJson('ctes', outline('WITH RECURSIVE a(x, "y") AS (SELECT 1, 2), b AS MATERIALIZED (SELECT 3) SELECT x FROM a, b'), 'recursive with a(x,y)={select [1 | 2]}, b={select [3]} select [x] from (a comma b)'),
  },
  {
    name: 'FROM after IS DISTINCT or IS NOT DISTINCT, and a FROM inside brackets, do not end the select list',
    cases: [],
    check: () =>
      expectJson('list', outline('SELECT DISTINCT a IS DISTINCT FROM b AS d, c IS NOT DISTINCT FROM e, extract(year FROM f), g FROM t WHERE h'), 'select [a IS DISTINCT FROM b AS d | c IS NOT DISTINCT FROM e | extract(year FROM f) | g] from t'),
  },
  {
    name: 'the FROM clause is a left-associative join tree; a parenthesised group is a subtree; a comma binds looser than a JOIN',
    cases: [],
    check: () =>
      expectJson('group', outline('SELECT 1 FROM A JOIN B ON A.x = B.x LEFT JOIN (C JOIN D ON C.y = D.y) ON B.z = C.z'), 'select [1] from ((A inner B) left (C inner D))') ??
      expectJson('comma', outline('SELECT 1 FROM A, B RIGHT JOIN C ON B.x = C.x, D'), 'select [1] from ((A comma (B right C)) comma D)') ??
      expectJson('kinds', outline('SELECT 1 FROM A NATURAL LEFT OUTER JOIN B JOIN C USING (x) CROSS JOIN D FULL JOIN E ON left(A.n, 1) = E.n RIGHT JOIN F ON 1'), 'select [1] from (((((A natural left B) inner C using) cross D) full E) right F)'),
  },
  {
    name: 'a join nested without brackets, which gives one right item two ON conditions, is one Problem at the second ON',
    cases: [],
    check: () =>
      expectJson('nested', outline('SELECT 1 FROM a LEFT JOIN b JOIN c ON b.x = c.x ON a.x = b.x'), shapeMessage({ kind: 'nestedJoin' }) + ' @ON') ??
      expectJson('using', outline('SELECT 1 FROM a LEFT JOIN b JOIN c USING (x) USING (y)'), shapeMessage({ kind: 'nestedJoin' }) + ' @USING') ??
      expectJson('bracketed', outline('SELECT 1 FROM a LEFT JOIN (b JOIN c ON b.x = c.x) ON a.x = b.x JOIN d'), 'select [1] from ((a left (b inner c)) inner d)'),
  },
  {
    name: 'with no FROM the select list ends at a WHERE, GROUP, HAVING, ORDER, LIMIT, OFFSET or FETCH, but not at a column named window',
    cases: [],
    check: () =>
      expectJson('order', outline('SELECT a, b ORDER BY a'), 'select [a | b]') ??
      expectJson('where', outline('SELECT 1 WHERE x LIMIT 2 UNION SELECT window, 2'), 'select [1] union select [window | 2]'),
  },
  {
    name: 'a FROM item is a table, a function call or a subquery, with its alias, schema and LATERAL',
    cases: [],
    check: () =>
      expectJson('items', outline('SELECT 1 FROM public.users AS u, json_each(t.labels) j, (SELECT 1 AS x) s(x), LATERAL (SELECT 2) l, "My T" "q"'), 'select [1] from ((((public.users u comma call j) comma sub{select [1 AS x]} s) comma lateral sub{select [2]} l) comma My T q)'),
  },
  {
    name: 'UNION, INTERSECT and EXCEPT give one select for each arm, and the tail of the last arm is not a FROM item',
    cases: [],
    check: () => expectJson('arms', outline('SELECT a FROM t UNION ALL SELECT b FROM u WHERE x INTERSECT SELECT c FROM w ORDER BY 1 LIMIT 2'), 'select [a] from t union select [b] from u union select [c] from w'),
  },
  {
    name: 'a column named window and a qualified p.window are not clauses (the trends query of the case study)',
    cases: [],
    check: () =>
      expectJson(
        'trends',
        outline(
          "SELECT measure, window, at, day, value, n FROM (\n  SELECT p.measure, p.window, w.to_ms / 1000.0 AS at,\n         COALESCE(p.day, date(w.to_ms / 1000, 'unixepoch')) AS day, p.value, p.n,\n         row_number() OVER (PARTITION BY p.measure ORDER BY p.window IS NULL, p.window DESC, p.day DESC) AS newest\n  FROM points p LEFT JOIN windows w ON w.id = p.window)\nWHERE newest <= :points ORDER BY measure, newest DESC",
        ),
        "select [measure | window | at | day | value | n] from sub{select [p.measure | p.window | w.to_ms / 1000.0 AS at | COALESCE(p.day, date(w.to_ms / 1000, 'unixepoch')) AS day | p.value | p.n | row_number() OVER (PARTITION BY p.measure ORDER BY p.window IS NULL, p.window DESC, p.day DESC) AS newest] from (points p left windows w)}",
      ),
  },
  {
    name: 'a statement that is no SELECT, INSERT, UPDATE, DELETE or MERGE, or whose outline cannot be read, is one Problem at the place',
    cases: [{ ...base, transform: { fileName: '/p/q.sql', content: 'PRAGMA user_version\n' } }],
    check: ([o]) => {
      const pragma = shapeMessage({ kind: 'statement', word: 'PRAGMA' })
      return expectJson('pragma', outline('PRAGMA user_version'), pragma + ' @PRAGMA') ??
        expectJson('open', outline('SELECT (a FROM t'), shapeMessage({ kind: 'unbalanced', bracket: '(' }) + ' @(') ??
        expectJson('close', outline('SELECT a) FROM t'), shapeMessage({ kind: 'unbalanced', bracket: ')' }) + ' @)') ??
        expectJson('with', outline('WITH x SELECT 1'), shapeMessage({ kind: 'with' }) + ' @SELECT') ??
        expectJson('from', outline('SELECT a FROM'), shapeMessage({ kind: 'from' }) + ' @FROM') ??
        expectJson('empty', outline('-- @one'), shapeMessage({ kind: 'statement', word: '' }) + ' @') ??
        expectJson('transform', problems(o, 'PRAGMA user_version\n').filter((p) => p[0] === pragma), [[pragma, 'PRAGMA']])
    },
  },
  {
    name: 'a LEFT JOIN makes every entry of its right side nullable; JOIN, CROSS JOIN and a comma keep the columns as the lock has them',
    cases: [],
    check: () =>
      expectJson('left', scopeText('SELECT 1 FROM users u LEFT JOIN posts p ON p.author_id = u.id'), 'u(id, name, bio?) p(id?, author_id?, title?)') ??
      expectJson('inner', scopeText('SELECT 1 FROM users u JOIN posts p ON 1 CROSS JOIN posts q, users v'), 'u(id, name, bio?) p(id, author_id, title?) q(id, author_id, title?) v(id, name, bio?)'),
  },
  {
    name: 'a RIGHT JOIN makes every earlier entry nullable, a FULL JOIN both sides; a comma binds looser than a JOIN',
    cases: [],
    check: () =>
      expectJson('right', scopeText('SELECT 1 FROM users u JOIN users v ON 1 RIGHT JOIN posts p ON 1'), 'u(id?, name?, bio?) v(id?, name?, bio?) p(id, author_id, title?)') ??
      expectJson('full', scopeText('SELECT 1 FROM users u FULL OUTER JOIN posts p ON 1'), 'u(id?, name?, bio?) p(id?, author_id?, title?)') ??
      expectJson('comma', scopeText('SELECT 1 FROM users u, users v RIGHT JOIN posts p ON 1'), 'u(id, name, bio?) v(id?, name?, bio?) p(id, author_id, title?)'),
  },
  {
    name: 'a parenthesised right side of a LEFT JOIN is one side: all its entries are nullable; the left side is not',
    cases: [],
    check: () => expectJson('group', scopeText('SELECT 1 FROM users u LEFT JOIN (posts p JOIN users v ON 1) ON 1'), 'u(id, name, bio?) p(id?, author_id?, title?) v(id?, name?, bio?)'),
  },
  {
    name: 'a self-join gives two entries with their own aliases, a column alias list renames in order, and a bare name in two entries is ambiguous',
    cases: [],
    check: () => {
      const q = 'SELECT 1 FROM users a LEFT JOIN users b ON 1 JOIN posts AS t(k, owner)'
      const only = 'SELECT 1 FROM users u LEFT JOIN posts p ON 1'
      return expectJson('self', scopeText(q), 'a(id, name, bio?) b(id?, name?, bio?) t(k, owner, title?)') ??
        expectJson('qualified', resolved(q, 'b', 'name'), 'null {"kind":"column","table":"users","column":"name"}') ??
        expectJson('renamed', resolved(q, 't', 'owner'), 'not null {"kind":"column","table":"posts","column":"author_id"}') ??
        expectJson('ambiguous', resolved(q, undefined, 'name'), 'ambiguous') ??
        expectJson('message', typingMessage({ kind: 'ambiguous', name: 'name' }), 'HSQL5003: column name is in more than one FROM item: qualify it, a.name') ??
        expectJson('bare', resolved(only, undefined, 'title'), 'null {"kind":"column","table":"posts","column":"title"}') ??
        expectJson('case', resolved(only, 'U', 'NAME'), 'not null {"kind":"column","table":"users","column":"name"}') ??
        expectJson('unknown', resolved(only, 'p', 'nope'), annotateMessage('col', 'nope', { kind: 'unresolved', name: 'nope' }))
    },
  },
  {
    name: 'NATURAL and USING joins are Problems with the rewrite; a LATERAL subquery, a call and a table the lock lacks give annotate for their columns',
    cases: [],
    check: () =>
      expectJson('natural', scopeText('SELECT 1 FROM users u NATURAL JOIN posts p'), 'u(id, name, bio?) p(id, author_id, title?) refused ' + typingMessage({ kind: 'natural' }) + ' @NATURAL') ??
      expectJson('using', scopeText('SELECT 1 FROM users u JOIN posts p USING (id)'), 'u(id, name, bio?) p(id, author_id, title?) refused ' + typingMessage({ kind: 'using' }) + ' @USING') ??
      expectJson('lateral', resolved('SELECT 1 FROM users u, LATERAL (SELECT 1 AS n) l', 'l', 'n'), annotateMessage('col', 'n', { kind: 'call' })) ??
      expectJson('call', resolved('SELECT 1 FROM users u, json_each(u.bio) j', 'j', 'value'), annotateMessage('col', 'value', { kind: 'call' })) ??
      expectJson('bare in call', resolved('SELECT 1 FROM users u, json_each(u.bio)', undefined, 'value'), annotateMessage('col', 'value', { kind: 'call' })) ??
      expectJson('bare in table', resolved('SELECT 1 FROM users u, json_each(u.bio)', undefined, 'name'), 'not null {"kind":"column","table":"users","column":"name"}') ??
      expectJson('no table', resolved('SELECT 1 FROM ghosts g', 'g', 'x'), annotateMessage('col', 'x', { kind: 'table', name: 'ghosts' })),
  },
  {
    name: 'a bare column is S.Table[col] and is null when the column allows NULL or its entry is on a null side of the join tree; an alias names it',
    cases: [],
    check: () =>
      expectJson('plain', typing('SELECT u.id, name, bio AS about FROM users u', 'sqlite', ''), "id: S.users['id'] | name: S.users['name'] | about: S.users['bio']?") ??
      expectJson('outer', typing('SELECT u.id, p.id pid, p.title FROM users u LEFT JOIN posts p ON 1', 'sqlite', ''), "id: S.users['id'] | pid: S.posts['id']? | title: S.posts['title']?") ??
      expectJson('unresolved', typing('SELECT u.nope, outer_t.id FROM users u', 'sqlite', ''), 'nope: annotate(unresolved) | id: annotate(unresolved)') ??
      expectJson('ambiguous', typing('SELECT id FROM users u, posts p', 'sqlite', ''), 'id: annotate(unresolved) | refused ' + typingMessage({ kind: 'ambiguous', name: 'id' }) + ' @id'),
  },
  {
    name: 'a.* and * are expanded from the scope entries in order and typed as bare columns; a * over a call, or over an unknown alias, is a Problem',
    cases: [],
    check: () =>
      expectJson('qualified', typing('SELECT u.*, p.title FROM users u LEFT JOIN posts p ON 1', 'sqlite', ''), "id: S.users['id'] | name: S.users['name'] | bio: S.users['bio']? | title: S.posts['title']?") ??
      expectJson('right', typing('SELECT p.* FROM users u LEFT JOIN posts p ON 1', 'sqlite', ''), "id: S.posts['id']? | author_id: S.posts['author_id']? | title: S.posts['title']?") ??
      expectJson('call', typing('SELECT * FROM pragma_table_info(:p) j', 'sqlite', ''), 'refused ' + typingMessage({ kind: 'star', what: 'j' }) + ' @*') ??
      expectJson('alias', typing('SELECT z.* FROM users u', 'sqlite', ''), 'refused ' + typingMessage({ kind: 'star', what: 'z' }) + ' @z.*'),
  },
  {
    name: 'json_each and json_tree have the columns that SQLite fixes, typed with their origin (the function and the column); any other SQLite table function stays annotate',
    cases: [],
    check: () => {
      const lock = 'key=json_each.key:, value=json_each.value:, type=json_each.type:, id=json_each.id:, parent=json_each.parent:'
      return expectJson('columns', typing('SELECT key, value, type, id, parent FROM json_each(:p)', 'sqlite', lock), 'key: number | bigint | string | Uint8Array? | value: number | bigint | string | Uint8Array? | type: string | id: number | parent: number?') ??
        expectJson('star', typing('SELECT * FROM json_tree(:p) t', 'sqlite', ''), 'key: number | bigint | string | Uint8Array? | value: number | bigint | string | Uint8Array? | type: string | atom: number | bigint | string | Uint8Array? | id: number | parent: number? | fullkey: string | path: string') ??
        expectJson('other origin', typing('SELECT value FROM json_each(:p)', 'sqlite', 'value=users.name:'), 'value: annotate(origin)') ??
        expectJson('other function', typing('SELECT name FROM pragma_table_info(:p)', 'sqlite', 'name=pragma_table_info.name:'), 'name: annotate(call)')
    },
  },
  {
    name: 'a Postgres column of a LATERAL subquery, table function, unnest or VALUES takes the lock type as nullable at the top of a statement; in a CTE it is typed by the item that reads it; with no lock type or on SQLite it is annotate',
    cases: [],
    check: () =>
      expectJson('lateral', typing('SELECT l.n FROM users u, LATERAL (SELECT 1 AS n) l', 'postgres', 'n:int4'), 'n: number?') ??
      expectJson('unnest', typing('SELECT t FROM unnest(:tags) AS t', 'postgres', 't:text'), 't: string?') ??
      expectJson('values', typing('SELECT v.a FROM (VALUES (1)) AS v(a)', 'postgres', 'a:int4'), 'a: number?') ??
      expectJson('no type', typing('SELECT l.n FROM users u, LATERAL (SELECT 1 AS n) l', 'postgres', ''), 'n: annotate(call)') ??
      expectJson('no TS type', typing('SELECT t FROM unnest(:tags) AS t', 'postgres', 't:geometry'), 't: annotate(dbType)') ??
      expectJson('cte', typing('WITH c AS (SELECT l.n FROM users u, LATERAL (SELECT 1 AS n) l) SELECT n FROM c', 'postgres', 'n:int4'), 'n: number?') ??
      expectJson('sqlite', typing('SELECT value FROM pragma_table_info(:p)', 'sqlite', 'value:TEXT'), 'value: annotate(call)'),
  },
  {
    name: 'two output columns with one name are a Problem at the second, also after * is expanded',
    cases: [],
    check: () =>
      expectJson('items', typing('SELECT u.id, p.id FROM users u, posts p', 'sqlite', ''), "id: S.users['id'] | id: S.posts['id'] | refused " + typingMessage({ kind: 'duplicate', name: 'id' }) + ' @p.id') ??
      expectJson('star', typing('SELECT * FROM users u, posts p', 'sqlite', ''), "id: S.users['id'] | name: S.users['name'] | bio: S.users['bio']? | id: S.posts['id'] | author_id: S.posts['author_id'] | title: S.posts['title']? | refused " + typingMessage({ kind: 'duplicate', name: 'id' }) + ' @*'),
  },
  {
    name: 'count(..) is not null: bigint from a Postgres lock or by the rule, number for SQLite',
    cases: [],
    check: () =>
      expectJson('sqlite', typing('SELECT count(*) AS n, count(p.id) FILTER (WHERE 1) m FROM users u LEFT JOIN posts p ON 1', 'sqlite', ''), 'n: number | m: number') ??
      expectJson('lock', typing('SELECT count(*) AS n FROM users', 'postgres', 'n:int8'), 'n: bigint') ??
      expectJson('no lock', typing('SELECT count(*) AS n FROM users', 'postgres', ''), 'n: bigint') ??
      expectJson('number', typing('SELECT count(*) AS n FROM users', 'postgres', 'n:int4'), 'n: number'),
  },
  {
    name: 'row_number(), rank() and dense_rank() with OVER are not null; the same rank with no OVER, and lag(..), are other expressions',
    cases: [],
    check: () =>
      expectJson('ranks', typing('SELECT row_number() OVER (ORDER BY id) AS a, rank() OVER w b, dense_rank() over (PARTITION BY name ORDER BY id) AS c FROM users', 'sqlite', ''), 'a: number | b: number | c: number') ??
      expectJson('postgres', typing('SELECT row_number() OVER () AS a FROM users', 'postgres', 'a:int8'), 'a: bigint') ??
      expectJson('other', typing('SELECT lag(id) OVER (ORDER BY id) AS a, row_number() AS b FROM users', 'postgres', 'a:int4, b:int8'), 'a: number? | b: bigint?'),
  },
  {
    name: 'coalesce is not null when an argument is a non-null literal or a column that is not null after the join tree; its base type comes from the lock, else from the argument',
    cases: [],
    check: () =>
      expectJson('literal', typing("SELECT coalesce(bio, 'none') AS a, coalesce(p.id, 0) AS b FROM users u LEFT JOIN posts p ON 1", 'sqlite', ''), 'a: string | b: number') ??
      expectJson('column', typing('SELECT coalesce(p.title, u.name) AS a FROM users u LEFT JOIN posts p ON 1', 'sqlite', ''), "a: S.users['name']") ??
      expectJson('lock', typing("SELECT coalesce(bio, 'none') AS a FROM users u", 'postgres', 'a:text'), 'a: string') ??
      expectJson('null', typing('SELECT coalesce(bio, p.title) AS a FROM users u LEFT JOIN posts p ON 1', 'sqlite', ''), 'a: annotate(expression)') ??
      expectJson('postgres null', typing('SELECT coalesce(bio, NULL) AS a FROM users u', 'postgres', 'a:text'), 'a: string?') ??
      expectJson('mixed', typing('SELECT coalesce(u.name, 0) AS a, coalesce(bio, 0, 1) AS b, coalesce(u.id, 0) AS c FROM users u', 'sqlite', ''), 'a: annotate(mixed) | b: annotate(mixed) | c: S.users[\'id\']'),
  },
  {
    name: 'json_build_object, json_object and the array that wraps them give the shape of their pairs: columns and literals are typed from the scope, any other value is unknown, and a form that is no pair list keeps the type of any expression',
    cases: [],
    check: () =>
      expectJson('sqlite', typing("SELECT json_group_array(json_object('id', p.id, 'title', p.title, 'kind', 'post', 'n', 1, 'x', p.id + 1) ORDER BY p.id, p.title) AS posts FROM users u JOIN posts p ON p.author_id = u.id GROUP BY u.id", 'sqlite', ''), "posts: json {id: S.posts['id'], title: S.posts['title']?, kind: string, n: number, x: unknown}[]") ??
      expectJson('left join and nested', typing("SELECT json_object('who', json_object('id', u.id), 'tags', json_group_array(p.title)) AS a FROM users u LEFT JOIN posts p ON 1 GROUP BY u.id", 'sqlite', ''), "a: json {who: {id: S.users['id']}, tags: S.posts['title']?[]}") ??
      expectJson('postgres null', typing("SELECT json_agg(json_build_object('id', p.id)) AS a FROM posts p", 'postgres', 'a:json'), "a: json {id: S.posts['id']}[]?") ??
      expectJson('postgres group', typing("SELECT json_agg(json_build_object('id', p.id)) AS a FROM posts p GROUP BY p.author_id", 'postgres', 'a:json'), "a: json {id: S.posts['id']}[]") ??
      expectJson('postgres filter', typing("SELECT json_agg(json_build_object('id', p.id)) FILTER (WHERE p.id > 1) AS a FROM posts p GROUP BY p.author_id", 'postgres', 'a:json'), "a: json {id: S.posts['id']}[]?") ??
      expectJson('postgres coalesce', typing("SELECT coalesce(json_agg(json_build_object('id', p.id)), '[]') AS a, coalesce(json_agg(p.id), '{}') AS b FROM posts p", 'postgres', 'a:json, b:json'), "a: json {id: S.posts['id']}[] | b: unknown") ??
      expectJson('bare object', typing("SELECT json_build_object('id', u.id, 'bio', u.bio) AS a FROM users u", 'postgres', 'a:json'), "a: json {id: S.users['id'], bio: S.users['bio']?}") ??
      expectJson('not a pair list', typing("SELECT json_object('a', 1, 'a', 2) AS a, json_object('a') AS b, json_object(u.name, 1) AS c FROM users u", 'sqlite', ''), 'a: annotate(expression) | b: annotate(expression) | c: annotate(expression)') ??
      expectJson('other dialect names', typing("SELECT json_agg(u.id) AS a FROM users u", 'sqlite', ''), 'a: annotate(expression)'),
  },
  {
    name: 'a scalar subquery that selects one JSON object or array is typed in its own scope with the outer columns visible; it is not NULL only when it aggregates with no GROUP BY, HAVING, LIMIT, OFFSET, FETCH or set operation, and coalesce(.., \'[]\') gives the list',
    cases: [],
    check: () => {
      const sub = (inner: string, dialect: 'postgres' | 'sqlite', coalesced = false): string => {
        const item = '(' + inner + ')'
        return typing('SELECT u.id, ' + (coalesced ? "coalesce(" + item + ", '[]')" : item) + ' AS a FROM users u', dialect, dialect === 'postgres' ? 'id:int4, a:json' : '')
      }
      const agg = "json_agg(json_build_object('id', p.id, 'by', u.id, 'in', id)) FROM posts p WHERE p.author_id = u.id"
      const arr = "json_group_array(json_object('id', p.id, 'by', u.id)) FROM posts p WHERE p.author_id = u.id"
      return expectJson('sqlite array', sub('SELECT ' + arr, 'sqlite'), "id: S.users['id'] | a: json {id: S.posts['id'], by: S.users['id']}[]") ??
        expectJson('postgres array is null over no rows', sub('SELECT ' + agg, 'postgres'), "id: S.users['id'] | a: json {id: S.posts['id'], by: S.users['id'], in: S.posts['id']}[]?") ??
        expectJson('postgres coalesce', sub('SELECT ' + agg, 'postgres', true), "id: S.users['id'] | a: json {id: S.posts['id'], by: S.users['id'], in: S.posts['id']}[]") ??
        expectJson('sqlite coalesce', sub('SELECT ' + arr, 'sqlite', true), "id: S.users['id'] | a: json {id: S.posts['id'], by: S.users['id']}[]") ??
        expectJson('group by', sub('SELECT ' + arr + ' GROUP BY p.author_id', 'sqlite'), "id: S.users['id'] | a: json {id: S.posts['id'], by: S.users['id']}[]?") ??
        expectJson('limit', sub('SELECT ' + agg + ' LIMIT 5', 'postgres'), "id: S.users['id'] | a: json {id: S.posts['id'], by: S.users['id'], in: S.posts['id']}[]?") ??
        expectJson('object, no aggregate', sub("SELECT json_object('t', p.title) FROM posts p WHERE p.id = u.id", 'sqlite'), "id: S.users['id'] | a: json {t: S.posts['title']?}?") ??
        expectJson('other forms keep the old rule', sub('SELECT ' + arr + ' UNION ALL SELECT ' + arr, 'sqlite'), "id: S.users['id'] | a: annotate(expression)")
    },
  },
  {
    name: 'json_agg is NULL over no rows also in a grand-total group (ROLLUP, CUBE, GROUPING SETS, an empty set); a cast in a pair takes the JSON meaning of its type; DISTINCT keeps the rule of any expression',
    cases: [],
    check: () =>
      expectJson('group', typing("SELECT json_agg(p.id) AS a FROM posts p GROUP BY p.author_id, p.id", 'postgres', 'a:json'), "a: json S.posts['id'][]") ??
      expectJson('rollup', typing("SELECT json_agg(p.id) AS a FROM posts p GROUP BY ROLLUP (p.author_id)", 'postgres', 'a:json'), "a: json S.posts['id'][]?") ??
      expectJson('cube', typing("SELECT json_agg(p.id) AS a FROM posts p GROUP BY p.id, CUBE (p.author_id)", 'postgres', 'a:json'), "a: json S.posts['id'][]?") ??
      expectJson('sets', typing("SELECT json_agg(p.id) AS a FROM posts p GROUP BY GROUPING SETS ((p.author_id), (p.id))", 'postgres', 'a:json'), "a: json S.posts['id'][]?") ??
      expectJson('empty set', typing("SELECT json_agg(p.id) AS a FROM posts p GROUP BY ()", 'postgres', 'a:json'), "a: json S.posts['id'][]?") ??
      expectJson('empty set in sets', typing("SELECT json_agg(p.id) AS a FROM posts p GROUP BY GROUPING SETS ((p.author_id), ())", 'postgres', 'a:json'), "a: json S.posts['id'][]?") ??
      expectJson('call in group', typing("SELECT json_agg(p.id) AS a FROM posts p GROUP BY lower(p.title)", 'postgres', 'a:json'), "a: json S.posts['id'][]") ??
      expectJson('distinct', typing("SELECT json_agg(DISTINCT p.id) AS a, json_group_array(DISTINCT p.id) AS b FROM posts p", 'postgres', 'a:json, b:json'), 'a: unknown? | b: unknown?') ??
      expectJson('casts', typing("SELECT json_agg(json_build_object('a', p.id::text, 'b', cast(p.title as text), 'c', p.id::nope, 'd', (p.id + 1)::text, 'e', 1.5::float8)) AS a FROM posts p", 'postgres', 'a:json'), 'a: json {a: string, b: string?, c: unknown, d: unknown, e: number}[]?'),
  },
  {
    name: 'inside JSON a numeric is unknown (a JSON number is a double: the parse rounds its digits), an int8 is a number with the safe-integer check, and a cast gives a numeric a type',
    cases: [],
    check: () => {
      const tables = tablesOf('t(n:numeric!, f:int8!, i:int4, d:price_t!)')
      const row = (sql: string, dialect: 'postgres'): string => {
        const r = readShape(tokensOf(sql, dialect))
        if (r.kind === 'bad') return 'no outline'
        const ctx = { dialect, types: DEFAULT_MAP, tables }
        const emit = emitCtx(ctx, [])
        const m = new VirtualModule(sql, undefined)
        rowInterface(emit, m, 'QRow', typeQuery(ctx, r.query, lockColsOf('a:json'), new Map()).cols, [], [])
        return (m.output().text.split('\n')[1] ?? '').trim()
      }
      return expectJson('numeric and int8', row("SELECT json_agg(json_build_object('n', n, 'f', f, 'i', i, 'lit', 1.5, 'k', 7)) AS a FROM t GROUP BY f", 'postgres'), 'a: { n: unknown; f: number; i: number | null; lit: unknown; k: number }[]') ??
        expectJson('casts', row("SELECT json_agg(json_build_object('s', n::text, 'x', cast(n as float8), 'back', n::numeric)) AS a FROM t GROUP BY f", 'postgres'), 'a: { s: string; x: number; back: unknown }[]') ??
        expectJson('domain', row("SELECT json_agg(json_build_object('d', d)) AS a FROM t GROUP BY f", 'postgres'), 'a: { d: unknown }[]')
    },
  },
  {
    name: 'inside JSON a SQLite column or cast is read by its declared type: an integer type is a safe integer, REAL, FLOAT and DOUBLE a double, TEXT a string, and NUMERIC, DECIMAL, DATE, BLOB and ANY are unknown',
    cases: [],
    check: () => {
      const tables = tablesOf('t(a:INTEGER!, r:REAL!, s:TEXT!, n:NUMERIC!, d:DATE!, b:BLOB!, x:ANY!)')
      const test = (sql: string): string => {
        const r = readShape(tokensOf(sql, 'sqlite'))
        if (r.kind === 'bad') return 'no outline'
        const ctx = { dialect: 'sqlite' as const, types: DEFAULT_MAP, tables }
        const col = typeQuery(ctx, r.query, [], new Map()).cols[0]
        const shape = col?.type.kind === 'json' ? col.type.shape : undefined
        return shape === undefined ? 'not json' : jsonOf(emitCtx(ctx, []), shape).test
      }
      const safe = (k: string): string => "'" + k + "' in e && Number.isSafeInteger(e." + k + ')'
      const finite = (k: string): string => "'" + k + "' in e && typeof e." + k + " === 'number'"
      const string = (k: string): string => "'" + k + "' in e && typeof e." + k + " === 'string'"
      const any = (k: string): string => "'" + k + "' in e && true"
      return expectJson('columns and casts', test("SELECT json_group_array(json_object('a', a, 'r', r, 's', s, 'n', n, 'd', d, 'b', b, 'x', x, 'ci', CAST(s AS INTEGER), 'cb', CAST(s AS BIGINT), 'cr', CAST(s AS REAL), 'cf', CAST(s AS FLOAT), 'cd', CAST(s AS DOUBLE), 'ct', CAST(a AS TEXT), 'cn', CAST(s AS NUMERIC), 'cm', CAST(s AS DECIMAL), 'cx', CAST(s AS DATE), 'cy', CAST(s AS BLOB))) AS j FROM t"),
        "Array.isArray(v) && v.every((e) => typeof e === 'object' && e !== null && " + [safe('a'), finite('r'), string('s'), any('n'), any('d'), any('b'), any('x'), safe('ci'), safe('cb'), finite('cr'), finite('cf'), finite('cd'), string('ct'), any('cn'), any('cm'), any('cx'), any('cy')].join(' && ') + ')')
    },
  },
  {
    name: 'a literal that is not NULL is not null with its type, from the lock when it has one (a Postgres 1.5 is numeric, a string); NULL is another expression',
    cases: [],
    check: () =>
      expectJson('sqlite', typing("SELECT 1 AS a, 'x' AS b, -1.5 AS c, NULL AS d", 'sqlite', ''), 'a: number | b: string | c: number | d: annotate(expression)') ??
      expectJson('postgres', typing("SELECT 1.5 AS a, 'x' AS b, NULL AS c", 'postgres', 'a:numeric, b:text, c:text'), 'a: string | b: string | c: string?'),
  },
  {
    name: 'a bare column is null when the select has an aggregate and no GROUP BY; with a GROUP BY it keeps what the join tree gives',
    cases: [],
    check: () =>
      expectJson('collapsed', typing('SELECT u.id, max(u.name) AS m, 1 AS one FROM users u', 'sqlite', ''), "id: S.users['id']? | m: annotate(expression) | one: number") ??
      expectJson('window', typing('SELECT u.id, sum(u.id) OVER () AS s FROM users u', 'sqlite', ''), "id: S.users['id'] | s: annotate(expression)") ??
      expectJson('grouped', typing('SELECT u.id, count(*) AS n FROM users u GROUP BY u.id', 'sqlite', ''), "id: S.users['id'] | n: number") ??
      expectJson('subquery', typing('SELECT u.id, (SELECT max(p.id) FROM posts p) AS m FROM users u', 'sqlite', ''), "id: S.users['id'] | m: annotate(expression)"),
  },
  {
    name: 'a column grouped under ROLLUP, CUBE or GROUPING SETS is null whatever its column allows; a plain GROUP BY is not',
    cases: [],
    check: () =>
      expectJson('rollup', typing('SELECT u.id, u.name, count(*) AS n FROM users u GROUP BY ROLLUP (u.id)', 'sqlite', ''), "id: S.users['id']? | name: S.users['name'] | n: number") ??
      expectJson('cube', typing('SELECT u.id, u.name FROM users u GROUP BY CUBE (u.id, u.name)', 'sqlite', ''), "id: S.users['id']? | name: S.users['name']?") ??
      expectJson('sets', typing('SELECT u.id FROM users u GROUP BY GROUPING SETS ((u.id), ())', 'sqlite', ''), "id: S.users['id']?") ??
      expectJson('plain', typing('SELECT u.id FROM users u GROUP BY u.id', 'sqlite', ''), "id: S.users['id']") ??
      expectJson('only inside the brackets', typing('SELECT u.id, u.name FROM users u GROUP BY u.id, ROLLUP (u.name)', 'sqlite', ''), "id: S.users['id'] | name: S.users['name']?") ??
      expectJson('qualifier', typing('SELECT u.id, p.id AS pid FROM users u, posts p GROUP BY u.id, ROLLUP (p.id)', 'sqlite', ''), "id: S.users['id'] | pid: S.posts['id']?") ??
      expectJson('star', typing('SELECT u.* FROM users u GROUP BY ROLLUP (u.bio)', 'sqlite', ''), "id: S.users['id'] | name: S.users['name'] | bio: S.users['bio']?"),
  },
  {
    name: 'when the lock names another origin for a bare column than the query text resolves, the item is annotate; no origin in the lock is no disagreement',
    cases: [],
    check: () =>
      expectJson('agrees', typing('SELECT u.name FROM users u', 'sqlite', 'name=users.name:TEXT'), "name: S.users['name']") ??
      expectJson('differs', typing('SELECT u.name FROM users u', 'sqlite', 'name=posts.title:TEXT'), 'name: annotate(origin)') ??
      expectJson('none', typing('SELECT u.name FROM users u', 'sqlite', 'name'), "name: S.users['name']") ??
      expectJson('expression', typing('SELECT u.name || 1 AS x FROM users u', 'sqlite', 'x=users.name:TEXT'), 'x: annotate(expression)'),
  },
  {
    name: 'any other expression is the lock base type | null for Postgres and annotate for SQLite; a Postgres type with no TS type is annotate',
    cases: [],
    check: () =>
      expectJson('postgres', typing('SELECT u.id * 2 AS d, u.name::text AS t, now() AS now FROM users u', 'postgres', 'd:int4, t:text, now:timestamptz'), 'd: number? | t: string? | now: string?') ??
      expectJson('sqlite', typing('SELECT u.id * 2 AS d, CASE WHEN u.id = 1 THEN 2 END AS c FROM users u', 'sqlite', ''), 'd: annotate(expression) | c: annotate(expression)') ??
      expectJson('enum', typing('SELECT u.id + 0 AS e FROM users u', 'postgres', 'e:mood'), 'e: annotate(dbType)') ??
      expectJson('no lock', typing('SELECT u.id + 0 AS e FROM users u', 'postgres', ''), 'e: annotate(dbType)'),
  },
  {
    name: 'an item takes its name from the lock, else its alias, else its column or function name',
    cases: [],
    check: () =>
      expectJson('names', typing('SELECT u.id, u.name AS who, u.bio b, count(*), CASE WHEN 1 THEN 2 END FROM users u', 'postgres', ''), "id: S.users['id']? | who: S.users['name']? | b: S.users['bio']? | count: bigint | : annotate(dbType)") ??
      expectJson('lock', typing('SELECT 1 + 2 FROM users', 'sqlite', '1 + 2'), '1 + 2: annotate(expression)'),
  },
  {
    name: 'a column of UNION, INTERSECT or EXCEPT is null when it is null in any arm; arms that agree on the column keep it, arms that agree on the type give that type',
    cases: [],
    check: () =>
      expectJson('same', typing('SELECT id FROM users UNION SELECT id FROM users u2 EXCEPT SELECT id FROM users u3', 'sqlite', ''), "id: S.users['id']") ??
      expectJson('left', typing('SELECT name FROM users UNION SELECT u.name FROM posts p LEFT JOIN users u ON 1', 'sqlite', ''), "name: S.users['name']?") ??
      expectJson('type', typing('SELECT id FROM users UNION ALL SELECT author_id FROM posts INTERSECT SELECT 1', 'sqlite', ''), 'id: number') ??
      expectJson('null arm', typing('SELECT name FROM users UNION SELECT title FROM posts', 'sqlite', ''), 'name: string?'),
  },
  {
    name: 'SQLite arms with two base types give annotate and Postgres takes the lock type; the lock origin of SQLite must be a column of one arm',
    cases: [],
    check: () =>
      expectJson('sqlite', typing('SELECT id FROM users UNION SELECT title FROM posts', 'sqlite', ''), 'id: annotate(arms)') ??
      expectJson('postgres', typing('SELECT id FROM users UNION SELECT title FROM posts', 'postgres', 'id:text'), 'id: string?') ??
      expectJson('postgres no lock', typing('SELECT id FROM users UNION SELECT title FROM posts', 'postgres', ''), 'id: annotate(dbType)') ??
      expectJson('origin', typing('SELECT name FROM users UNION SELECT title FROM posts', 'sqlite', 'name=posts.title:TEXT'), 'name: string?') ??
      expectJson('other origin', typing('SELECT name FROM users UNION SELECT title FROM posts', 'sqlite', 'name=users.bio:TEXT'), 'name: annotate(origin)') ??
      expectJson('one arm', typing('SELECT name FROM users', 'sqlite', 'name=users.bio:TEXT'), 'name: annotate(origin)') ??
      expectJson('cte, origin of the last arm', typing('WITH u AS (SELECT id FROM users UNION SELECT id FROM posts) SELECT id FROM u', 'sqlite', 'id=posts.id:INTEGER'), 'id: number') ??
      expectJson('union, origin of the first arm', typing('SELECT id FROM users UNION SELECT id FROM posts', 'sqlite', 'id=users.id:INTEGER'), 'id: number') ??
      expectJson('cte, origin of another type', typing('WITH u AS (SELECT id FROM users UNION SELECT id FROM posts) SELECT id FROM u', 'sqlite', 'id=users.name:TEXT'), 'id: annotate(origin)') ??
      expectJson('postgres cte, annotate column', typing('WITH u AS (SELECT id + 1 AS n FROM users) SELECT n FROM u', 'postgres', 'n:int4'), 'n: number?'),
  },
  {
    name: 'under types.int8 number, the read of a Postgres column follows its database type: arms that agree on number but differ in it (UNION of int4 and int8), a CASE, and a literal in a CTE past int4 or with a point read as int8 or text, and int2 with int4 still read as the adapter\'s numbers',
    cases: [],
    check: () => {
      const types = typeMapOf({ int8: 'number', timestamp: 'string' }, NO_DB_TYPES)
      const tables = tablesOf('t(a:int8!, b:int8!, n:int4!, m:int2!)')
      const reads = (sql: string, lock: string): string => {
        const r = readShape(tokensOf(sql, 'postgres'))
        if (r.kind === 'bad') return 'no outline'
        const ctx = { dialect: 'postgres' as const, types, tables }
        const emit = emitCtx(ctx, [])
        return typeQuery(ctx, r.query, lockColsOf(lock), new Map()).cols.map((c) => {
          const spec = readOf(emit, c, undefined)
          return c.name + ': ' + (spec.kind === 'unreadable' ? 'unreadable' : readFunction(spec))
        }).join(' | ')
      }
      return expectJson('two int8 columns', reads('SELECT a AS x FROM t UNION SELECT b FROM t', 'x:int8'), 'x: int8') ??
        expectJson('int4 and int8', reads('SELECT n AS x FROM t UNION SELECT a FROM t', 'x:int8'), 'x: int8') ??
        expectJson('int2 and int4', reads('SELECT m AS x FROM t UNION SELECT n FROM t', 'x:int4'), 'x: real') ??
        expectJson('cte of int4 and int8', reads('WITH c AS (SELECT n AS x FROM t UNION SELECT a FROM t) SELECT x FROM c', 'x:int8'), 'x: int8OrNull') ??
        expectJson('cte of int2 and int4', reads('WITH c AS (SELECT m AS x FROM t UNION SELECT n FROM t) SELECT x FROM c', 'x:int4'), 'x: real') ??
        expectJson('case', reads('SELECT CASE WHEN a > 0 THEN a ELSE b END AS x FROM t', 'x:int8'), 'x: int8OrNull') ??
        expectJson('literals', reads('WITH c AS (SELECT 1 AS i, 10000000000 AS l, 1.5 AS d) SELECT i, l, d FROM c', 'i:int4, l:int8, d:numeric'), 'i: real | l: int8 | d: text') ??
        expectJson('literal, no lock', reads('SELECT 10000000000 AS l', ''), 'l: int8')
    },
  },
  {
    name: 'a bracketed arm of a set operation, also the first one, gives its own arms; a bracketed set operation is a subquery in FROM',
    cases: [],
    check: () =>
      expectJson('first', outline('(SELECT a FROM t) UNION (SELECT b FROM u)'), 'select [a] from t union select [b] from u') ??
      expectJson('nested', outline('SELECT a FROM t UNION ALL ((SELECT b FROM u ORDER BY 1 LIMIT 2) INTERSECT SELECT c FROM w) ORDER BY 1'), 'select [a] from t union select [b] from u union select [c] from w') ??
      expectJson('from', outline('SELECT 1 FROM ((SELECT a FROM t) UNION (SELECT b FROM u)) s, ((SELECT 1) x JOIN y ON 1)'), 'select [1] from (sub{select [a] from t union select [b] from u} s comma (sub{select [1]} x inner y))') ??
      expectJson('typed', typing('(SELECT id FROM users) UNION (SELECT p.id FROM posts p LEFT JOIN users u ON 1)', 'sqlite', ''), 'id: number'),
  },
  {
    name: 'a CTE or subquery gives its columns to the outer query by name, not by position; a CTE column list renames them',
    cases: [],
    check: () =>
      expectJson('cte', typing('WITH x AS (SELECT p.id, u.name FROM users u LEFT JOIN posts p ON 1) SELECT name, id FROM x', 'sqlite', ''), "name: S.users['name'] | id: S.posts['id']?") ??
      expectJson('list', typing('WITH x(k, v) AS (SELECT id, bio FROM users) SELECT v, k FROM x', 'sqlite', ''), "v: S.users['bio']? | k: S.users['id']") ??
      expectJson('alias list', typing('WITH x AS (SELECT id, bio FROM users) SELECT y.b, y.a FROM x AS y(a, b)', 'sqlite', ''), "b: S.users['bio']? | a: S.users['id']") ??
      expectJson('subquery', typing('SELECT s.n, s.id FROM (SELECT bio AS n, id FROM users) s', 'sqlite', ''), "n: S.users['bio']? | id: S.users['id']") ??
      expectJson('outer join', typing('SELECT u.id, s.n FROM users u LEFT JOIN (SELECT id AS n FROM posts) s ON 1', 'sqlite', ''), "id: S.users['id'] | n: S.posts['id']?") ??
      expectJson('later cte', typing('WITH a AS (SELECT id FROM users), b AS (SELECT id FROM a) SELECT b.id FROM b', 'sqlite', ''), "id: S.users['id']") ??
      expectJson('shadow', typing('WITH users AS (SELECT title AS name FROM posts) SELECT name FROM users', 'sqlite', ''), "name: S.posts['title']?") ??
      expectJson('nested', typing('SELECT s.id FROM (WITH x AS (SELECT id FROM users) SELECT id FROM x) s', 'sqlite', ''), "id: S.users['id']"),
  },
  {
    name: 'a WITH RECURSIVE column is typed again with the CTE own columns until nothing changes, so a null reaches the column that reads it',
    cases: [],
    check: () => {
      const rec = 'SELECT c.b, p.id FROM c LEFT JOIN posts p ON 1'
      const lock = 'a:int4, b:int4'
      return expectJson('fixpoint', typing('WITH RECURSIVE c(a, b) AS (SELECT id AS x, id AS y FROM users UNION ALL ' + rec + ') SELECT a, b FROM c', 'postgres', lock), 'a: number? | b: number?') ??
        expectJson('sqlite', typing('WITH RECURSIVE c(n) AS (SELECT id FROM users UNION ALL SELECT c.n FROM c) SELECT n FROM c', 'sqlite', ''), "n: S.users['id']")
    },
  },
  {
    name: 'the case study query: the CTE count carries through the LEFT JOIN, coalesce is a number, max needs an annotation, the outer side is null',
    cases: [],
    check: () =>
      expectJson(
        'top authors',
        typing(
          'WITH recent AS (SELECT user_id, count(*) AS posts, max(at) AS last_post FROM events WHERE at >= :since GROUP BY user_id)\nSELECT u.id, u.name, coalesce(r.posts, 0) AS posts, r.last_post, r.user_id\nFROM users u LEFT JOIN recent r ON r.user_id = u.id ORDER BY posts DESC LIMIT :limit',
          'sqlite',
          'id=users.id:INTEGER, name=users.name:TEXT, posts, last_post, user_id=events.user_id:INTEGER',
        ),
        "id: S.users['id'] | name: S.users['name'] | posts: number | last_post: annotate(expression) | user_id: S.events['user_id']?",
      ),
  },
  {
    name: 'a parameter compared with a bare column, on either side, has the base type of the column, not null; LIKE gives string for any column',
    cases: [],
    check: () =>
      expectJson('both sides', paramsText('SELECT 1 FROM users u WHERE u.id = :id AND :since <= u.name AND bio <> :b AND u.id >= :lo', 'sqlite', ''), "id: S.users['id'] | since: S.users['name'] | b: S.users['bio'] | lo: S.users['id']") ??
      expectJson('like', paramsText('SELECT 1 FROM users u WHERE u.id LIKE :a AND u.bio NOT LIKE :b ESCAPE :c', 'sqlite', ''), 'a: string | b: string | c: annotate(shape)') ??
      expectJson('left join', paramsText('SELECT 1 FROM users u LEFT JOIN posts p ON p.author_id = u.id AND p.title = :t', 'sqlite', ''), "t: S.posts['title']"),
  },
  {
    name: '(:p IS NULL OR c = :p) adds null to the column type; a parameter that is only tested for NULL has no shape',
    cases: [],
    check: () =>
      expectJson('gate', paramsText('SELECT 1 FROM users u WHERE (:id IS NULL OR u.id = :id) AND (:n IS NOT NULL AND u.name = :n)', 'sqlite', ''), "id: S.users['id']? | n: S.users['name']?") ??
      expectJson('gate only', paramsText('SELECT 1 FROM users WHERE :x IS NULL', 'sqlite', ''), 'x: annotate(shape)') ??
      expectJson('postgres', paramsText('SELECT 1 FROM users WHERE :x IS NULL', 'postgres', 'x:int4'), 'x: number?'),
  },
  {
    name: 'colref IN (:a, :b) gives each parameter the column type; Postgres = ANY(:p), <> ALL(:p), != ALL(:p) and SQLite IN (SELECT value FROM json_each(:p)) give a list',
    cases: [],
    check: () =>
      expectJson('in', paramsText('SELECT 1 FROM users u WHERE u.id IN (:a, :b) AND u.name NOT IN (:c, 1, :d + 1)', 'sqlite', ''), "a: S.users['id'] | b: S.users['id'] | c: S.users['name'] | d: annotate(shape)") ??
      expectJson('any', paramsText('SELECT 1 FROM users u WHERE u.id = ANY(:ids)', 'postgres', 'ids:_int4'), "ids: S.users['id'][]") ??
      expectJson('all <>', paramsText('SELECT 1 FROM users WHERE id <> ALL(:ids)', 'postgres', 'ids:_int4'), "ids: S.users['id'][]") ??
      expectJson('all !=', paramsText('SELECT 1 FROM users u WHERE u.name != ALL(:names) AND u.id <> ALL(:ids)', 'postgres', 'names:_text, ids:_int4'), "names: S.users['name'][] | ids: S.users['id'][]") ??
      expectJson('json', paramsText('SELECT 1 FROM users u WHERE u.id IN (SELECT value FROM json_each(:ids))', 'sqlite', ''), "ids: S.users['id'][] json") ??
      expectJson('other json', paramsText('SELECT 1 FROM users u WHERE u.id IN (SELECT value FROM json_each(:ids) WHERE 1)', 'sqlite', ''), 'ids: annotate(shape)'),
  },
  {
    name: 'INSERT VALUES by position and SET c = :p give the column base type, null when the column allows NULL (also for Postgres)',
    cases: [],
    check: () =>
      expectJson('named', paramsText('INSERT INTO users (bio, id, name) VALUES (:bio, :id, :name), (:bio2, :id2, :name2)', 'sqlite', ''), "bio: S.users['bio']? | id: S.users['id'] | name: S.users['name'] | bio2: S.users['bio']? | id2: S.users['id'] | name2: S.users['name']") ??
      expectJson('positional', paramsText('INSERT OR REPLACE INTO users AS x VALUES (:a, :b, :c)', 'sqlite', ''), "a: S.users['id'] | b: S.users['name'] | c: S.users['bio']?") ??
      expectJson('set', paramsText('UPDATE users SET bio = :bio, name = :name WHERE id = :id', 'postgres', 'bio:text, name:text, id:int4'), "bio: S.users['bio']? | name: S.users['name'] | id: S.users['id']") ??
      expectJson('conflict', paramsText('INSERT INTO users (id, name) VALUES (:id, :n) ON CONFLICT (id) DO UPDATE SET bio = :bio WHERE users.id = :id2', 'sqlite', ''), "id: S.users['id'] | n: S.users['name'] | bio: S.users['bio']? | id2: S.users['id']") ??
      expectJson('select', paramsText('INSERT INTO posts (author_id) SELECT id FROM users WHERE name = :n', 'sqlite', ''), "n: S.users['name']") ??
      expectJson('part of a value', paramsText('UPDATE users SET name = :a || :b', 'sqlite', ''), 'a: annotate(shape) | b: annotate(shape)'),
  },
  {
    name: 'the SELECT of an INSERT gives no row: two items of one name and a * are no Problem, and a parameter that is a whole item takes the type of its target column, a json_each value makes its parameter a JSON list of it',
    cases: [],
    check: () =>
      expectJson('same name', marked('INSERT INTO posts (author_id, id) SELECT u.id, p.id FROM users u, posts p WHERE u.name = :n', 'sqlite', ''), "n: S.users['name']") ??
      expectJson('same name postgres', marked('INSERT INTO posts (author_id, id) SELECT u.id, p.id FROM users u, posts p WHERE u.name = :n', 'postgres', 'n:text'), "n: S.users['name']") ??
      expectJson('star', marked('INSERT INTO posts SELECT * FROM json_each(:p)', 'sqlite', ''), 'p: annotate(shape)') ??
      expectJson('whole item', marked('INSERT INTO posts (author_id, title) SELECT :a, :t', 'sqlite', ''), "a: S.posts['author_id'] | t: S.posts['title']?") ??
      expectJson('no column list', marked('INSERT INTO users SELECT :a, :b, :c', 'postgres', 'a:int4, b:text, c:text'), "a: S.users['id'] | b: S.users['name'] | c: S.users['bio']?") ??
      expectJson('part of an item', marked('INSERT INTO posts (author_id) SELECT :a + 1', 'sqlite', ''), 'a: annotate(shape)') ??
      expectJson('json', marked('INSERT INTO posts (author_id, id) SELECT :a, value FROM json_each(:ids)', 'sqlite', ''), "a: S.posts['author_id'] | ids: S.posts['id'][] json") ??
      expectJson('json qualified', marked('INSERT INTO posts (id) SELECT j.value FROM users u, json_each(:ids) j WHERE u.id = :u', 'sqlite', ''), "ids: S.posts['id'][] json | u: S.users['id']") ??
      expectJson('json with a with list', marked('INSERT INTO posts (author_id, id) WITH x AS (SELECT 1) SELECT :a, value FROM json_each(:ids)', 'sqlite', ''), "a: S.posts['author_id'] | ids: S.posts['id'][] json") ??
      expectJson('two json_each', marked('INSERT INTO posts (id) SELECT value FROM json_each(:a), json_each(:b)', 'sqlite', ''), 'a: annotate(shape) | b: annotate(shape)') ??
      expectJson('json after a star', marked('INSERT INTO posts (id) SELECT *, value FROM json_each(:a)', 'sqlite', ''), 'a: annotate(shape)') ??
      expectJson('postgres is no list', marked('INSERT INTO posts (id) SELECT value FROM json_each(:a)', 'postgres', 'a:json'), 'a: unknown'),
  },
  {
    name: 'UPDATE .. FROM and DELETE .. USING read parameters in the scope of the target and the other tables',
    cases: [],
    check: () =>
      expectJson('update from', paramsText('UPDATE posts SET title = :t FROM users u WHERE u.id = posts.author_id AND u.name = :n', 'postgres', 't:text, n:text'), "t: S.posts['title']? | n: S.users['name']") ??
      expectJson('delete using', paramsText('DELETE FROM posts p USING users u WHERE p.author_id = u.id AND u.bio = :b AND p.id = :id', 'postgres', 'b:text, id:int4'), "b: S.users['bio'] | id: S.posts['id']"),
  },
  {
    name: 'any other shape is the database type for Postgres and annotate for SQLite: arithmetic, coalesce, LIMIT with no number, a column that is not found',
    cases: [],
    check: () =>
      expectJson('postgres', paramsText('SELECT 1 FROM users u WHERE u.id * 2 = :a AND coalesce(u.bio, 1) = :b AND u.nope = :c LIMIT :n', 'postgres', 'a:int4, b:text, c:int8, n:int8'), 'a: number | b: string | c: bigint | n: bigint') ??
      expectJson('sqlite', paramsText('SELECT 1 FROM users u WHERE u.id * 2 = :a AND coalesce(u.bio, 1) = :b AND u.nope = :c LIMIT :n * 2', 'sqlite', ''), 'a: annotate(shape) | b: annotate(shape) | c: annotate(shape) | n: annotate(shape)') ??
      expectJson('enum', paramsText('SELECT 1 LIMIT :n', 'postgres', 'n:mood'), 'n: annotate(dbType)') ??
      expectJson('no lock', paramsText('SELECT 1 LIMIT :n', 'postgres', ''), 'n: annotate(dbType)') ??
      expectJson('ambiguous', paramsText('SELECT 1 FROM users u, posts p WHERE id = :a', 'sqlite', ''), 'a: annotate(shape)'),
  },
  {
    name: 'SQLite types a parameter in LIMIT and OFFSET, BETWEEN, a LIKE pattern of literals, CAST, a count comparison and a row value; Postgres and a form outside the fixed runs keep their rule',
    cases: [],
    check: () => {
      const sqlite = (sql: string): string => paramsText(sql, 'sqlite', '')
      return (
        expectJson('limit', sqlite('SELECT 1 FROM users u LIMIT :n OFFSET :m'), 'n: number | m: number') ??
        expectJson('between', sqlite('SELECT 1 FROM users u WHERE u.name NOT BETWEEN :a AND :b AND u.id BETWEEN 1 AND :c AND u.id BETWEEN :d AND 9'), "a: S.users['name'] | b: S.users['name'] | c: S.users['id'] | d: S.users['id']") ??
        expectJson('between inside an expression', sqlite('SELECT 1 FROM users u WHERE u.id BETWEEN :a + 1 AND :b * 2'), 'a: annotate(shape) | b: annotate(shape)') ??
        expectJson('like', sqlite("SELECT 1 FROM users u WHERE u.name LIKE '%' || :p || '%' AND u.bio NOT LIKE :q || '_' ESCAPE '\\'"), 'p: string | q: string') ??
        expectJson('like with two parameters', sqlite("SELECT 1 FROM users u WHERE u.name LIKE :a || :b"), 'a: annotate(shape) | b: annotate(shape)') ??
        expectJson('like on postgres', paramsText("SELECT 1 FROM users u WHERE u.name LIKE '%' || :p", 'postgres', 'p:text'), 'p: string') ??
        expectJson('cast', sqlite('SELECT CAST(:a AS INTEGER), CAST(:b AS VARCHAR(10)), CAST(:c AS BLOB), CAST(:d AS REAL) FROM users u'), 'a: number | b: string | c: Uint8Array | d: number') ??
        expectJson('count', sqlite('SELECT u.id FROM users u GROUP BY u.id HAVING count(*) > :a AND :b <= count(u.name) AND count(DISTINCT u.bio) = :c AND count(*) + 1 = :d'), 'a: number | b: number | c: number | d: annotate(shape)') ??
        expectJson('row value', sqlite('SELECT 1 FROM users u, posts p WHERE (u.id, u.name) > (:a, :b) AND (:c, :d) = (p.id, p.title) AND (u.id, :e) = (p.id, p.title)'), "a: S.users['id'] | b: S.users['name'] | c: S.posts['id'] | d: S.posts['title'] | e: S.posts['title']") ??
        expectJson('row value inside a call', sqlite('SELECT 1 FROM users u WHERE max(u.id, u.name) = (:a, :b)'), 'a: annotate(shape) | b: annotate(shape)') ??
        expectJson('postgres', paramsText('SELECT 1 FROM users u WHERE u.id BETWEEN :a AND :b AND (u.id, u.name) = (:c, :d) LIMIT :n', 'postgres', 'a:int4, b:int4, c:int8, d:text, n:int8'), 'a: number | b: number | c: bigint | d: string | n: bigint')
      )
    },
  },
  {
    name: 'two uses of one parameter that give two types are annotate; the same column twice is one type; SQLite adds a use with no shape',
    cases: [],
    check: () =>
      expectJson('two columns', paramsText('SELECT 1 FROM users u, posts p WHERE u.id = :a AND p.id = :a', 'sqlite', ''), 'a: annotate(conflict)') ??
      expectJson('same', paramsText('SELECT 1 FROM users u WHERE u.id = :a OR :a = u.id', 'sqlite', ''), "a: S.users['id']") ??
      expectJson('list and scalar', paramsText('SELECT 1 FROM users u WHERE u.id = ANY(:a) AND u.id = :a', 'postgres', 'a:_int4'), 'a: annotate(conflict)') ??
      expectJson('sqlite other', paramsText('SELECT 1 FROM users u WHERE u.id = :a AND u.id * 2 = :a', 'sqlite', ''), 'a: annotate(shape)') ??
      expectJson('postgres other', paramsText('SELECT 1 FROM users u WHERE u.id = :a LIMIT :a', 'postgres', 'a:int4'), "a: S.users['id']"),
  },
  {
    name: 'a parameter in a subquery, a CTE, a scalar subquery or a set operation arm is read in the scope of its own select',
    cases: [],
    check: () =>
      expectJson('scalar', paramsText('SELECT 1 FROM users u WHERE u.id IN (SELECT p.author_id FROM posts p WHERE p.title = :t) AND EXISTS (SELECT 1 FROM posts q WHERE q.id = :i)', 'sqlite', ''), "t: S.posts['title'] | i: S.posts['id']") ??
      expectJson('from', paramsText('SELECT 1 FROM (SELECT id FROM users WHERE name = :n) s WHERE s.id = :m', 'sqlite', ''), "n: S.users['name'] | m: S.users['id']") ??
      expectJson('cte', paramsText('WITH c AS (SELECT id FROM users WHERE name = :n), d AS (DELETE FROM posts WHERE id = :d RETURNING id) SELECT c.id FROM c WHERE c.id = :m', 'sqlite', ''), "n: S.users['name'] | d: S.posts['id'] | m: S.users['id']") ??
      expectJson('arms', paramsText('SELECT id FROM users WHERE name = :a UNION SELECT id FROM posts WHERE title = :b', 'sqlite', ''), "a: S.users['name'] | b: S.posts['title']") ??
      expectJson('recursive', paramsText('WITH RECURSIVE c(n) AS (SELECT id FROM users WHERE name = :a UNION ALL SELECT c.n FROM c WHERE c.n = :b) SELECT n FROM c', 'sqlite', ''), "a: S.users['name'] | b: S.users['id']"),
  },
  {
    name: 'RETURNING of an INSERT is typed as select items in the scope of the target table; * is expanded; the lock has no origin to agree with',
    cases: [],
    check: () =>
      expectJson('items', typing('INSERT INTO users (id, name) VALUES (:id, :n) RETURNING id, bio, name AS who', 'postgres', 'id:int4, bio:text, who:text'), "id: S.users['id'] | bio: S.users['bio']? | who: S.users['name']") ??
      expectJson('star', typing('INSERT INTO posts (author_id) VALUES (1) RETURNING *', 'sqlite', ''), "id: S.posts['id'] | author_id: S.posts['author_id'] | title: S.posts['title']?") ??
      expectJson('expression', typing('INSERT INTO posts (author_id) VALUES (1) RETURNING id + 1 AS next', 'postgres', 'next:int4'), 'next: number?') ??
      expectJson('no returning', typing('INSERT INTO posts (author_id) VALUES (1)', 'sqlite', ''), ''),
  },
  {
    name: 'RETURNING of UPDATE .. FROM and DELETE .. USING reads the target and the FROM items; a column of the target is not made null by the statement',
    cases: [],
    check: () =>
      expectJson('update from', typing('UPDATE posts SET title = :t FROM users u WHERE u.id = posts.author_id RETURNING posts.id, u.name, title, u.bio', 'postgres', ''), "id: S.posts['id'] | name: S.users['name'] | title: S.posts['title']? | bio: S.users['bio']?") ??
      expectJson('delete', typing('DELETE FROM posts p USING users u WHERE p.author_id = u.id RETURNING p.id AS pid, u.id', 'postgres', ''), "pid: S.posts['id'] | id: S.users['id']") ??
      expectJson('update', typing('UPDATE users SET bio = NULL RETURNING *', 'sqlite', ''), "id: S.users['id'] | name: S.users['name'] | bio: S.users['bio']?") ??
      expectJson('duplicate', typing('UPDATE posts SET title = :t FROM users u RETURNING posts.id, u.id', 'postgres', ''), "id: S.posts['id'] | id: S.users['id'] | refused " + typingMessage({ kind: 'duplicate', name: 'id' }) + ' @u.id'),
  },
  {
    name: 'a MERGE is typed over its target and source: a SET or INSERT parameter takes its target column, a source column is null with a WHEN NOT MATCHED BY SOURCE arm, a target column keeps its table, merge_action() is not null',
    cases: [],
    check: () => {
      const m = (arms: string, returning: string): string => 'MERGE INTO posts p USING users u ON u.id = p.author_id ' + arms + ' RETURNING ' + returning
      const insert = 'WHEN NOT MATCHED THEN INSERT (author_id, title) VALUES (u.id, :t)'
      return expectJson('arms', marked(m('WHEN MATCHED THEN UPDATE SET title = :u ' + insert, 'p.id'), 'postgres', 'u:text, t:text'), "u: S.posts['title']? | t: S.posts['title']?") ??
        expectJson('no by source', typing(m(insert, "p.id, p.title, u.id AS uid, u.bio, merge_action() AS act"), 'postgres', 'id:int4, title:text, uid:int4, bio:text, act:text'), "id: S.posts['id'] | title: S.posts['title']? | uid: S.users['id'] | bio: S.users['bio']? | act: 'INSERT' | 'UPDATE' | 'DELETE'") ??
        expectJson('by source', typing(m(insert + ' WHEN NOT MATCHED BY SOURCE THEN DELETE', 'p.id, p.title, u.id AS uid, u.bio'), 'postgres', 'id:int4, title:text, uid:int4, bio:text'), "id: S.posts['id'] | title: S.posts['title']? | uid: S.users['id']? | bio: S.users['bio']?") ??
        expectJson('no returning', typing('MERGE INTO posts p USING users u ON u.id = p.author_id WHEN MATCHED THEN DELETE', 'postgres', ''), '') ??
        expectJson('subquery source', marked('MERGE INTO users u USING (SELECT id, name FROM users WHERE id > :min) AS s ON s.id = u.id WHEN MATCHED THEN UPDATE SET bio = :b', 'postgres', 'min:int4, b:text'), "min: S.users['id'] | b: S.users['bio']?")
    },
  },
  {
    name: 'a part of any kind inside a MERGE is refused at its opening mark, and the rest of the statement is typed as written',
    cases: [],
    check: () => {
      const sql = 'MERGE INTO users u USING posts p ON u.id = p.author_id /*if :n*/ AND u.name = :n /*end*/ WHEN MATCHED THEN UPDATE SET /*if :b*/ bio = :b, /*end*/ name = :c /*on :f*/ || \'x\' /*end*/'
      return expectJson('merge', marked(sql, 'postgres', 'n:text, b:text, c:text'), "n?: string | b?: S.users['bio']? | c: S.users['name'] | " + refused({ kind: 'merge', mark: '/*if :n*/' }, '/*if :n*/') + ' | ' + refused({ kind: 'merge', mark: '/*if :b*/' }, '/*if :b*/') + ' | ' + refused({ kind: 'merge', mark: '/*on :f*/' }, '/*on :f*/'))
    },
  },
  {
    name: 'an INSERT, UPDATE or DELETE inside a CTE gives its RETURNING columns to the outer query by name, though Postgres reports no origin for them',
    cases: [],
    check: () =>
      expectJson('delete', typing('WITH d AS (DELETE FROM posts WHERE id = :id RETURNING id, title) SELECT d.title, d.id FROM d', 'postgres', 'title:text, id:int4'), "title: S.posts['title']? | id: S.posts['id']") ??
      expectJson('insert', typing('WITH ins AS (INSERT INTO users (id, name) VALUES (:id, :n) RETURNING id AS uid, bio) SELECT uid, bio FROM ins', 'sqlite', ''), "uid: S.users['id'] | bio: S.users['bio']?") ??
      expectJson('left join', typing('WITH u AS (UPDATE users SET name = :n RETURNING id, name) SELECT p.id, u.name FROM posts p LEFT JOIN u ON u.id = p.author_id', 'sqlite', ''), "id: S.posts['id'] | name: S.users['name']?") ??
      expectJson('no returning', typing('WITH d AS (DELETE FROM posts) SELECT 1 AS one', 'sqlite', ''), 'one: number'),
  },
  {
    name: 'an if part that is one whole AND term of WHERE or HAVING makes its parameter optional with the non-null type of the column, also inside a subquery; Postgres types it the same',
    cases: [],
    check: () =>
      expectJson('where', marked('SELECT 1 FROM users u WHERE u.id > 0 /*if :n*/ AND u.name = :n /*end*/ /*if :b*/ AND u.bio = :b /*end*/ AND u.id = :i', 'sqlite', ''), "n?: S.users['name'] | b?: S.users['bio'] | i: S.users['id']") ??
      expectJson('having', marked('SELECT u.id FROM users u GROUP BY u.id HAVING count(*) > 0 /*if :n*/ AND u.id = :n /*end*/', 'sqlite', ''), "n?: S.users['id']") ??
      expectJson('subquery', marked('SELECT 1 FROM users u WHERE u.id > 0 /*if :t*/ AND EXISTS (SELECT 1 FROM posts p WHERE p.title = :t) /*end*/', 'sqlite', ''), "t?: S.posts['title']") ??
      expectJson('postgres', marked('SELECT 1 FROM users u WHERE u.id > 0 /*if :n*/ AND u.name = :n /*end*/', 'postgres', 'n:text'), "n?: S.users['name']"),
  },
  {
    name: 'an OR part, a part followed by OR, and a part with OR outside brackets are refused; OR inside brackets is fine',
    cases: [],
    check: () => {
      const orPart: PartProblem = { kind: 'orPart', mark: '/*if :n*/' }
      return (
        expectJson('or part', marked('SELECT 1 FROM users u WHERE u.id = 1 /*if :n*/ OR u.name = :n /*end*/', 'sqlite', ''), "n?: S.users['name'] | " + refused(orPart, '/*if :n*/')) ??
        expectJson('or inside', marked('SELECT 1 FROM users u WHERE u.id = 1 /*if :n*/ AND u.name = :n OR u.id = 1 /*end*/', 'sqlite', ''), "n?: S.users['name'] | " + refused(orPart, '/*if :n*/')) ??
        expectJson('or after', marked('SELECT 1 FROM users u WHERE u.id = 1 /*if :n*/ AND u.name = :n /*end*/ OR u.id = 2', 'sqlite', ''), "n?: S.users['name'] | " + refused(orPart, '/*if :n*/')) ??
        expectJson('brackets', marked('SELECT 1 FROM users u WHERE u.id = 1 /*if :n*/ AND (u.name = :n OR u.id = 1) /*end*/', 'sqlite', ''), "n?: S.users['name']")
      )
    },
  },
  {
    name: 'a mark inside a part is nested, an end with no part is stray, a part with no end is unclosed',
    cases: [],
    check: () =>
      expectJson('nested', marked('SELECT 1 FROM users u WHERE 1 = 1 /*if :a*/ AND u.id = :a /*if :b*/ AND u.name = :b /*end*/ /*end*/', 'sqlite', ''), "a?: S.users['id'] | b: S.users['name'] | " + refused({ kind: 'nested' }, '/*if :b*/')) ??
      expectJson('stray', marked('SELECT 1 FROM users u WHERE 1 = 1 /*end*/', 'sqlite', ''), refused({ kind: 'strayEnd' }, '/*end*/')) ??
      expectJson('unclosed', marked('SELECT 1 FROM users u WHERE 1 = 1 /*if :a*/ AND u.id = :a', 'sqlite', ''), "a: S.users['id'] | " + refused({ kind: 'unclosed', mark: '/*if :a*/' }, '/*if :a*/')) ??
      expectJson('malformed', marked('SELECT 1 FROM users u WHERE 1 = 1 /*if :a b*/ AND u.id = :a /*end*/', 'sqlite', ''), "a: S.users['id'] | " + refused({ kind: 'malformed' }, '/*if :a b*/')),
  },
  {
    name: 'a parameter that is used inside a part and outside it is refused at the outside use; a part that does not use its parameter is refused',
    cases: [],
    check: () =>
      expectJson('outside', marked('SELECT 1 FROM users u WHERE u.name = :n /*if :n*/ AND u.name = :n /*end*/', 'sqlite', ''), "n?: S.users['name'] | " + refused({ kind: 'outside', param: ':n', mark: '/*if :n*/' }, ':n')) ??
      expectJson('other parameter', marked('SELECT 1 FROM users u WHERE 1 = 1 /*if :n*/ AND u.name = :n AND u.id = :m /*end*/ AND u.id = :m', 'sqlite', ''), "n?: S.users['name'] | m: S.users['id'] | " + refused({ kind: 'outside', param: ':m', mark: '/*if :n*/' }, ':m')) ??
      expectJson('no use', marked('SELECT 1 FROM users u WHERE 1 = 1 /*if :n*/ AND u.id = :m /*end*/', 'sqlite', ''), "m: S.users['id'] | " + refused({ kind: 'noUse', mark: '/*if :n*/' }, '/*if :n*/')),
  },
  {
    name: 'a part that holds the WHERE word, is the first term after WHERE, has its AND at the end, or does not start with AND is refused with its rewrite',
    cases: [],
    check: () =>
      expectJson('whole where', marked('SELECT 1 FROM users u /*if :n*/ WHERE u.name = :n /*end*/', 'sqlite', ''), "n?: S.users['name'] | " + refused({ kind: 'firstTerm', mark: '/*if :n*/' }, '/*if :n*/')) ??
      expectJson('first term', marked('SELECT 1 FROM users u WHERE /*if :n*/ AND u.name = :n /*end*/', 'sqlite', ''), "n?: S.users['name'] | " + refused({ kind: 'firstTerm', mark: '/*if :n*/' }, '/*if :n*/')) ??
      expectJson('trailing and', marked('SELECT 1 FROM users u WHERE 1 = 1 /*if :n*/ u.name = :n AND /*end*/ AND u.id = 1', 'sqlite', ''), "n?: annotate(shape) | " + refused({ kind: 'trailingAnd', mark: '/*if :n*/' }, '/*if :n*/')) ??
      expectJson('not a term', marked('SELECT 1 FROM users u WHERE 1 = 1 /*if :n*/ u.name = :n /*end*/', 'sqlite', ''), "n?: annotate(shape) | " + refused({ kind: 'notTerm', mark: '/*if :n*/' }, '/*if :n*/')),
  },
  {
    name: 'a part around a select item, or in any clause but WHERE and HAVING, is refused',
    cases: [],
    check: () =>
      expectJson('select', marked('SELECT /*if :n*/ u.id, /*end*/ u.name FROM users u', 'sqlite', ''), refused({ kind: 'select', mark: '/*if :n*/' }, '/*if :n*/')) ??
      expectJson('order by', marked('SELECT 1 FROM users u ORDER BY /*if :n*/ u.id = :n /*end*/', 'sqlite', ''), "n?: annotate(shape) | " + refused({ kind: 'elsewhere', mark: '/*if :n*/' }, '/*if :n*/')),
  },
  {
    name: 'a flag part may hold any text and makes f an optional flag; when every form gives the same row the statement has one row, and the parameters of a part are typed as elsewhere',
    cases: [],
    check: () =>
      expectJson('same row', flagged('SELECT u.id FROM users u WHERE u.id > 0 /*on :f*/ AND u.name = :n /*end*/ /*off :g*/ AND u.id < 9 /*end*/', 'sqlite', '', ''), "flags f,g ; one{id: S.users['id']} ; n: S.users['name']") ??
      expectJson('no flag', flagged('SELECT u.id FROM users u', 'sqlite', '', ''), "one{id: S.users['id']}") ??
      expectJson('unclosed', flagged('SELECT u.id FROM users u WHERE 1 = 1 /*on :f*/ AND u.id > 0', 'sqlite', '', ''), "one{id: S.users['id']} ; " + refused({ kind: 'unclosed', mark: '/*on :f*/' }, '/*on :f*/')),
  },
  {
    name: 'a flag that adds an output column gives one row for each form, keyed by the flag values; a flag that does not change the row is part of the key too; Postgres reads each form lock columns',
    cases: [],
    check: () =>
      expectJson('adds', flagged('SELECT u.id /*on :withName*/ , u.name /*end*/ FROM users u', 'sqlite', '', ''), "flags withName ; withName=0{id: S.users['id']} ; withName=1{id: S.users['id'] | name: S.users['name']}") ??
      expectJson('off', flagged('SELECT u.id /*off :hide*/ , u.bio /*end*/ FROM users u', 'sqlite', '', ''), "flags hide ; hide=0{id: S.users['id'] | bio: S.users['bio']?} ; hide=1{id: S.users['id']}") ??
      expectJson('two flags', flagged('SELECT u.id /*on :a*/ , u.name /*end*/ FROM users u WHERE 1 = 1 /*on :b*/ AND u.id > 0 /*end*/', 'sqlite', '', ''), "flags a,b ; a=0,b=0{id: S.users['id']} ; a=0,b=1{id: S.users['id']} ; a=1,b=0{id: S.users['id'] | name: S.users['name']} ; a=1,b=1{id: S.users['id'] | name: S.users['name']}") ??
      expectJson('postgres', flagged('SELECT u.id /*on :f*/ , u.id + 1 AS next /*end*/ FROM users u', 'postgres', '', '0:id=users.id:int4|1:id=users.id:int4,next:int4'), "flags f ; f=0{id: S.users['id']} ; f=1{id: S.users['id'] | next: number?}"),
  },
  {
    name: 'a statement has at most 3 flags and so at most 8 forms; the 4th flag is refused',
    cases: [],
    check: () =>
      expectJson('three', formCount('SELECT u.id /*on :a*/ , u.name /*end*/ /*on :b*/ , u.bio /*end*/ /*on :c*/ , u.id AS i2 /*end*/ FROM users u'), 8) ??
      expectJson('four', marked('SELECT u.id /*on :a*/ , u.name /*end*/ /*on :b*/ , u.bio /*end*/ /*on :c*/ , u.id AS i2 /*end*/ /*on :d*/ , u.id AS i3 /*end*/ FROM users u', 'sqlite', ''), refused({ kind: 'tooManyFlags', name: 'd', max: 3 }, '/*on :d*/')),
  },
  {
    name: 'a flag is named by its marks: its name in the SQL as :f, or as an if part too, is refused; the flag is not read as a parameter',
    cases: [],
    check: () =>
      expectJson('outside', marked('SELECT u.id FROM users u WHERE u.id = :f /*on :f*/ AND 1 = 1 /*end*/', 'sqlite', ''), "f: S.users['id'] | " + refused({ kind: 'markValue', name: 'f', marks: '/*on :f*/ or /*off :f*/' }, ':f')) ??
      expectJson('two roles', marked('SELECT u.id FROM users u WHERE 1 = 1 /*if :f*/ AND u.id = :f /*end*/ /*off :f*/ AND 1 = 1 /*end*/', 'sqlite', ''), "f?: S.users['id'] | " + refused({ kind: 'markValue', name: 'f', marks: '/*on :f*/ or /*off :f*/' }, ':f') + ' | ' + refused({ kind: 'twoRoles', name: 'f' }, '/*if :f*/')) ??
      expectJson('unclosed', marked('SELECT u.id FROM users u WHERE 1 = 1 /*off :f*/ AND u.id > 0', 'sqlite', ''), refused({ kind: 'unclosed', mark: '/*off :f*/' }, '/*off :f*/')),
  },
  {
    name: 'an optional SET item is one whole item with its comma; p has the column type, null when the column allows it, and undefined leaves the column; Postgres types it the same',
    cases: [],
    check: () =>
      expectJson('trailing comma', marked('UPDATE users SET /*if :b*/ bio = :b, /*end*/ name = :n WHERE id = :i', 'sqlite', ''), "b?: S.users['bio']? | n: S.users['name'] | i: S.users['id']") ??
      expectJson('leading comma', marked('UPDATE users SET name = :n /*if :b*/ , bio = :b /*end*/ WHERE id = :i', 'sqlite', ''), "n: S.users['name'] | b?: S.users['bio']? | i: S.users['id']") ??
      expectJson('not null column', marked('UPDATE users SET /*if :n*/ name = :n, /*end*/ bio = NULL', 'postgres', 'n:text'), "n?: S.users['name']") ??
      expectJson('conflict', marked('INSERT INTO users (id, name) VALUES (:i, :a) ON CONFLICT (id) DO UPDATE SET /*if :b*/ bio = :b, /*end*/ name = :a', 'sqlite', ''), "i: S.users['id'] | a: S.users['name'] | b?: S.users['bio']?"),
  },
  {
    name: 'a SET part that is not one item with its comma, or a SET list with no item that is always on, is refused',
    cases: [],
    check: () =>
      expectJson('no comma', marked('UPDATE users SET /*if :b*/ bio = :b /*end*/, name = :n', 'sqlite', ''), "b?: S.users['bio']? | n: S.users['name'] | " + refused({ kind: 'setItem', mark: '/*if :b*/' }, '/*if :b*/')) ??
      expectJson('two items', marked('UPDATE users SET /*if :b*/ bio = :b, name = :n, /*end*/ id = 1', 'sqlite', ''), "b?: S.users['bio']? | n: S.users['name'] | " + refused({ kind: 'setItem', mark: '/*if :b*/' }, '/*if :b*/')) ??
      expectJson('all optional', marked('UPDATE users SET /*if :b*/ bio = :b, /*end*/ /*if :n*/ name = :n, /*end*/ WHERE id = 1', 'sqlite', ''), "b?: S.users['bio']? | n?: S.users['name'] | " + refused({ kind: 'setAlone', mark: '/*if :b*/' }, '/*if :b*/') + ' | ' + refused({ kind: 'setAlone', mark: '/*if :n*/' }, '/*if :n*/')),
  },
  {
    name: 'an optional INSERT column is a column part and a value part with the same name at the same place; p has the column type, null when the column allows it; a part with no partner, in another order, or in a many-row VALUES is refused',
    cases: [],
    check: () => {
      return (
        expectJson('pair', marked('INSERT INTO users (id /*if :b*/, bio /*end*/) VALUES (:i /*if :b*/, :b /*end*/)', 'sqlite', ''), "i: S.users['id'] | b?: S.users['bio']?") ??
        expectJson('no partner', marked('INSERT INTO users (id /*if :b*/, bio /*end*/) VALUES (:i, :b)', 'sqlite', ''), "i: S.users['id'] | b?: S.users['bio']? | " + refused({ kind: 'insertPair', mark: '/*if :b*/' }, '/*if :b*/')) ??
        expectJson('other order', marked('INSERT INTO posts (author_id /*if :t*/, title /*end*/ /*if :i*/, id /*end*/) VALUES (:a /*if :i*/, :i /*end*/ /*if :t*/, :t /*end*/)', 'sqlite', ''), "a: S.posts['author_id'] | i?: S.posts['title']? | t?: S.posts['id'] | " + [':t', ':i', ':i', ':t'].map((p) => refused({ kind: 'insertPair', mark: '/*if ' + p + '*/' }, '/*if ' + p + '*/')).join(' | ')) ??
        expectJson('rows', marked('INSERT INTO users (id /*if :b*/, bio /*end*/) VALUES (:i /*if :b*/, :b /*end*/), (:j, :c)', 'sqlite', ''), "i: S.users['id'] | b?: S.users['bio']? | j: S.users['id'] | c: S.users['bio']? | " + refused({ kind: 'insertRows', mark: '/*if :b*/' }, '/*if :b*/') + ' | ' + refused({ kind: 'insertPair', mark: '/*if :b*/' }, '/*if :b*/')) ??
        expectJson('item', marked('INSERT INTO users (id /*if :b*/ bio, /*end*/) VALUES (:i /*if :b*/, :b /*end*/)', 'sqlite', ''), "i: S.users['id'] | b?: S.users['bio']? | " + refused({ kind: 'insertItem', mark: '/*if :b*/' }, '/*if :b*/') + ' | ' + refused({ kind: 'insertPair', mark: '/*if :b*/' }, '/*if :b*/'))
      )
    },
  },
  {
    name: 'a NOT NULL column with no default as an optional INSERT column is a Problem; the lock default flag of the column decides',
    cases: [],
    check: () =>
      expectJson('no default', marked('INSERT INTO users (id /*if :n*/, name /*end*/) VALUES (:i /*if :n*/, :n /*end*/)', 'sqlite', ''), "i: S.users['id'] | n?: S.users['name'] | " + refused({ kind: 'noDefault', mark: '/*if :n*/', column: 'name' }, '/*if :n*/')) ??
      expectJson('default', marked('INSERT INTO posts (author_id /*if :i*/, id /*end*/) VALUES (:a /*if :i*/, :i /*end*/)', 'postgres', 'a:int4, i:int4'), "a: S.posts['author_id'] | i?: S.posts['id']") ??
      expectJson('null allowed', marked('WITH n AS (INSERT INTO users (id, name /*if :b*/, bio /*end*/) VALUES (:i, :a /*if :b*/, :b /*end*/) RETURNING id) SELECT id FROM n', 'sqlite', ''), "i: S.users['id'] | a: S.users['name'] | b?: S.users['bio']?"),
  },
  {
    name: 'a sort mark makes p a union of the choice names, and undefined is the first choice; the text between the marks is not read as part of the row',
    cases: [],
    check: () =>
      expectJson('sort', flagged('SELECT u.id FROM users u ORDER BY /*sort :order newest = u.id DESC | title = u.name, u.id*/ u.id DESC /*end*/ LIMIT 1', 'sqlite', '', ''), "sort order newest|title ; one{id: S.users['id']}") ??
      expectJson('postgres', flagged('SELECT u.id FROM users u WHERE u.id > :m ORDER BY /*sort :o a = u.id | b = u.name*/ u.id /*end*/', 'postgres', 'm:int4', ''), "sort o a|b ; one{id: S.users['id']} ; m: S.users['id']"),
  },
  {
    name: 'choices are split at a | outside brackets and strings that is not part of ||',
    cases: [],
    check: () =>
      expectJson('split', flagged("SELECT u.id FROM users u ORDER BY /*sort :o a = u.name || 'y' | b = (u.id | 1), u.id | c = 'a|b'*/ u.name || 'y' /*end*/", 'sqlite', '', ''), "sort o a|b|c ; one{id: S.users['id']}") ??
      expectJson('postgres', flagged("SELECT u.id FROM users u ORDER BY /*sort :o a = u.id | b = $$x|y$$*/ u.id /*end*/", 'postgres', '', ''), "sort o a|b ; one{id: S.users['id']}"),
  },
  {
    name: 'the text between the sort marks must equal the first choice; choices that do not read, a repeated name, a sort outside ORDER BY, and its name used as a parameter are refused',
    cases: [],
    check: () => {
      const order = (text: string): string => 'SELECT u.id FROM users u ORDER BY ' + text
      const drift = order('/*sort :o a = u.id DESC | b = u.name*/ u.id /*end*/')
      const mark = (name: string): string => '/*sort :' + name + ' …*/'
      return (
        expectJson('drift', marked(drift, 'sqlite', ''), refused({ kind: 'sortDrift', mark: mark('o'), first: 'u.id DESC' }, '/*sort :o a = u.id DESC | b = u.name*/')) ??
        expectJson('same text, other spacing', marked(order('/*sort :o a = u.id  DESC | b = u.name*/ u.id /* x */ DESC /*end*/'), 'sqlite', ''), '') ??
        expectJson('form', marked(order('/*sort :o a | b = u.name*/ u.id /*end*/'), 'sqlite', ''), refused({ kind: 'sortForm', mark: mark('o') }, '/*sort :o a | b = u.name*/')) ??
        expectJson('duplicate', marked(order('/*sort :o a = u.id | a = u.name*/ u.id /*end*/'), 'sqlite', ''), refused({ kind: 'sortDuplicate', mark: mark('o'), choice: 'a' }, '/*sort :o a = u.id | a = u.name*/')) ??
        expectJson('place', marked('SELECT /*sort :o a = u.id | b = u.name*/ u.id /*end*/ FROM users u', 'sqlite', ''), refused({ kind: 'sortPlace', mark: mark('o') }, '/*sort :o a = u.id | b = u.name*/')) ??
        expectJson('name as parameter', marked(order('/*sort :o a = u.id | b = u.name*/ u.id /*end*/ LIMIT :o'), 'sqlite', ''), 'o: number | ' + refused({ kind: 'markValue', name: 'o', marks: mark('o') }, ':o')) ??
        expectJson('unclosed', marked(order('/*sort :o a = u.id*/ u.id'), 'sqlite', ''), refused({ kind: 'unclosed', mark: mark('o') }, '/*sort :o a = u.id*/'))
      )
    },
  },
  {
    name: 'in SQLite non-strict mode a declared type with DATE, TIME or STAMP in its name is a string, before the NUMERIC default',
    cases: [],
    check: () => expectJson('types', ['DATETIME', 'timestamp', 'DATE', 'TIME', 'INTEGER', 'DECIMAL(10,2)', 'TEXT'].map((t) => tsOfDbType('sqlite', DEFAULT_MAP, t)), ['string', 'string', 'string', 'string', 'number', 'number', 'string']),
  },
  {
    name: 'a LIKE use of a parameter is a string and agrees with a comparison with a text column; with a column of another type the uses conflict',
    cases: [],
    check: () =>
      expectJson('like first', paramsText('SELECT 1 FROM users u WHERE u.name LIKE :q OR u.name = :q', 'sqlite', ''), 'q: string') ??
      expectJson('column first', paramsText('SELECT 1 FROM users u WHERE u.name = :q OR u.name LIKE :q', 'sqlite', ''), "q: S.users['name']") ??
      expectJson('conflict', paramsText('SELECT 1 FROM users u WHERE u.id = :q OR u.name LIKE :q', 'sqlite', ''), 'q: annotate(conflict)'),
  },
  {
    name: 'IS DISTINCT FROM in the SET list of an UPDATE is not the FROM of UPDATE .. FROM',
    cases: [],
    check: () =>
      expectJson('update', paramsText('UPDATE users SET bio = name IS DISTINCT FROM :p WHERE id = :id', 'sqlite', ''), "p: annotate(shape) | id: S.users['id']") ??
      expectJson('update from', paramsText('UPDATE posts SET title = u.name IS NOT DISTINCT FROM :p FROM users u WHERE u.id = posts.author_id AND u.name = :n', 'sqlite', ''), "p: annotate(shape) | n: S.users['name']"),
  },
  {
    name: 'an if part must be one whole term: its brackets close inside it and it does not run into the next clause',
    cases: [],
    check: () =>
      expectJson('order by', marked('SELECT 1 FROM users u WHERE 1 = 1 /*if :p*/ AND u.id = :p ORDER BY u.name /*end*/', 'sqlite', ''), "p?: S.users['id'] | " + refused({ kind: 'notWhole', mark: '/*if :p*/' }, '/*if :p*/')) ??
      expectJson('open bracket', marked('SELECT 1 FROM users u WHERE (u.id = 1 /*if :p*/ AND (u.name = :p /*end*/ ))', 'sqlite', ''), "p?: S.users['name'] | " + refused({ kind: 'notWhole', mark: '/*if :p*/' }, '/*if :p*/')) ??
      expectJson('close bracket', marked('SELECT 1 FROM users u WHERE (u.id = 1 /*if :p*/ AND u.name = :p) /*end*/', 'sqlite', ''), "p?: S.users['name'] | " + refused({ kind: 'notWhole', mark: '/*if :p*/' }, '/*if :p*/')) ??
      expectJson('limit', marked('SELECT 1 FROM users u WHERE 1 = 1 /*if :p*/ AND u.id = :p LIMIT 1 /*end*/', 'sqlite', ''), "p?: S.users['id'] | " + refused({ kind: 'notWhole', mark: '/*if :p*/' }, '/*if :p*/')) ??
      expectJson('whole', marked('SELECT 1 FROM users u WHERE 1 = 1 /*if :p*/ AND u.id IN (SELECT q.author_id FROM posts q WHERE q.title = :p ORDER BY q.id) /*end*/', 'sqlite', ''), "p?: S.posts['title']"),
  },
  {
    name: 'an if part after an OR of the same clause is refused, since its AND would bind to the last term only; OR in brackets or in an earlier clause is fine',
    cases: [],
    check: () =>
      expectJson('or before', marked('SELECT 1 FROM users u WHERE u.id = 1 OR u.id = 2 /*if :p*/ AND u.name = :p /*end*/', 'sqlite', ''), "p?: S.users['name'] | " + refused({ kind: 'orBefore', mark: '/*if :p*/' }, '/*if :p*/')) ??
      expectJson('brackets', marked('SELECT 1 FROM users u WHERE (u.id = 1 OR u.id = 2) /*if :p*/ AND u.name = :p /*end*/', 'sqlite', ''), "p?: S.users['name']") ??
      expectJson('subquery', marked('SELECT 1 FROM users u WHERE EXISTS (SELECT 1 FROM posts p WHERE p.id = 1 OR p.id = 2) /*if :p*/ AND u.name = :p /*end*/', 'sqlite', ''), "p?: S.users['name']") ??
      expectJson('inside the bracket', marked('SELECT 1 FROM users u WHERE u.id = 1 AND (u.id = 2 /*if :p*/ AND u.name = :p /*end*/)', 'sqlite', ''), "p?: S.users['name']"),
  },
  {
    name: 'the uses of a parameter are read in every form: a place that two forms type differently makes the parameter annotate',
    cases: [],
    check: () =>
      expectJson('swapped FROM', flagged('SELECT t.x FROM /*on :f*/ a t /*end*/ /*off :f*/ b t /*end*/ WHERE t.x = :p', 'sqlite', '', ''), "flags f ; f=0{x: S.b['x']} ; f=1{x: S.a['x']} ; p: annotate(conflict)") ??
      expectJson('same in both', flagged('SELECT t.x FROM a t /*on :f*/ , b u /*end*/ WHERE t.x = :p', 'sqlite', '', ''), "flags f ; one{x: S.a['x']} ; p: S.a['x']"),
  },
  {
    name: 'a form that the lock does not hold is a stale lock finding, over the first token of the statement',
    cases: [],
    check: () =>
      expectJson('missing form', flagged('SELECT u.id /*on :f*/ , u.name /*end*/ FROM users u', 'sqlite', '', '0:id=users.id'), "flags f ; f=0{id: S.users['id']} ; f=1{id: S.users['id'] | name: S.users['name']} ; refused " + STALE_MESSAGE + ' @SELECT') ??
      expectJson('whole lock', flagged('SELECT u.id /*on :f*/ , u.name /*end*/ FROM users u', 'sqlite', '', '0:id=users.id|1:id=users.id,name=users.name'), "flags f ; f=0{id: S.users['id']} ; f=1{id: S.users['id'] | name: S.users['name']}"),
  },
  {
    name: 'a SET part needs an item that is always on on the side of its comma: after it for a trailing comma, before it for a leading comma',
    cases: [],
    check: () =>
      expectJson('trailing, nothing after', marked('UPDATE users SET id = 1, /*if :a*/ bio = :a, /*end*/ WHERE id = 1', 'sqlite', ''), "a?: S.users['bio']? | " + refused({ kind: 'setAlone', mark: '/*if :a*/' }, '/*if :a*/')) ??
      expectJson('leading, nothing before', marked('UPDATE users SET /*if :a*/ , bio = :a /*end*/ id = 1 WHERE id = 1', 'sqlite', ''), "a?: annotate(shape) | " + refused({ kind: 'setAlone', mark: '/*if :a*/' }, '/*if :a*/')) ??
      expectJson('trailing, item after', marked('UPDATE users SET id = 1, /*if :a*/ bio = :a, /*end*/ name = :n WHERE id = 1', 'sqlite', ''), "a?: S.users['bio']? | n: S.users['name']") ??
      expectJson('leading, item before', marked('UPDATE users SET id = 1 /*if :a*/ , bio = :a /*end*/ WHERE id = 1', 'sqlite', ''), "a?: S.users['bio']?"),
  },
  {
    name: 'an INSERT column or value part needs an item that is always on before it in its bracket',
    cases: [],
    check: () =>
      expectJson('first', marked('INSERT INTO users (/*if :a*/, bio /*end*/) VALUES (/*if :a*/, :a /*end*/)', 'sqlite', ''), "a?: S.users['name'] | " + refused({ kind: 'insertFirst', mark: '/*if :a*/' }, '/*if :a*/') + ' | ' + refused({ kind: 'insertFirst', mark: '/*if :a*/' }, '/*if :a*/')) ??
      expectJson('after a fixed item', marked('INSERT INTO users (id /*if :a*/, bio /*end*/) VALUES (:i /*if :a*/, :a /*end*/)', 'sqlite', ''), "i: S.users['id'] | a?: S.users['bio']?"),
  },
  {
    name: 'one sort name in two marks is one parameter when the choices are the same, and a Problem when the choice lists differ; a choice with unbalanced brackets does not read',
    cases: [],
    check: () => {
      const inner = (choices: string, first: string): string => 'SELECT x.id FROM (SELECT u.id FROM users u ORDER BY /*sort :o a = u.id | b = u.name*/ u.id /*end*/ LIMIT 1) x ORDER BY /*sort :o ' + choices + '*/ ' + first + ' /*end*/'
      const mark = '/*sort :o …*/'
      return (
        expectJson('same', flagged(inner('a = x.id | b = x.id', 'x.id'), 'sqlite', '', ''), "sort o a|b ; one{id: S.users['id']}") ??
        expectJson('different', flagged(inner('c = x.id', 'x.id'), 'sqlite', '', ''), "sort o a|b ; one{id: S.users['id']} ; " + refused({ kind: 'sortChoices', name: 'o' }, '/*sort :o c = x.id*/')) ??
        expectJson('open bracket', marked('SELECT u.id FROM users u ORDER BY /*sort :o a = (u.id | b = u.name*/ u.id /*end*/', 'sqlite', ''), refused({ kind: 'sortForm', mark }, '/*sort :o a = (u.id | b = u.name*/')) ??
        expectJson('close bracket', marked('SELECT u.id FROM users u ORDER BY /*sort :o a = u.id) | b = u.name*/ u.id /*end*/', 'sqlite', ''), refused({ kind: 'sortForm', mark }, '/*sort :o a = u.id) | b = u.name*/'))
      )
    },
  },
  {
    name: 'schema.sql becomes one interface for each table of the lock, each column mapped to its DDL token; a @type annotation is Fits over the solved type, a nullable column keeps its null, and a brand is imported with no function written',
    cases: [schemaCase(SCHEMA_USERS, USERS, sqlite)],
    check: ([o]) => {
      const out = view(o?.transform, SCHEMA_USERS)
      return expectJson('module', out.split('\n'), [
        "import type { Fits } from '@exprtlabs/hyper-sql/check'",
        "import type { UserId } from '../src/ids.ts'",
        "import type { Email } from '../src/ids.ts'",
        'export interface Users {',
        '  id: Fits<UserId, boolean | bigint | number>',
        '  email: Fits<Email, string>',
        '  name: string',
        '  bio: string | null',
        '}',
        'export {}',
        'verbatim "UserId" <- "UserId"',
        'verbatim "\'../src/ids.ts\'" <- "\'../src/ids.ts\'"',
        'verbatim "Email" <- "Email"',
        'verbatim "\'../src/ids.ts\'" <- "\'../src/ids.ts\'"',
        'verbatim "id" <- "id"',
        'verbatim "UserId" <- "UserId"',
        'verbatim "email" <- "email"',
        'verbatim "Email" <- "Email"',
        'verbatim "name" <- "name"',
        'verbatim "bio" <- "bio"',
      ]) ?? (out.includes('function') ? 'a value function was written for a brand' : undefined)
    },
  },
  {
    name: 'a @type annotation on a column that the lock lacks, one type name from two files, and a database type with no TypeScript type are each a Problem, and the module still has every interface',
    cases: [
      schemaCase("CREATE TABLE t (\n  a INTEGER, -- @type A from './a.ts'\n  b INTEGER, -- @type A from './b.ts'\n  ghost INTEGER -- @type G from './g.ts'\n);\n", 't(a:INTEGER!, b:INTEGER!)', sqlite),
      schemaCase("CREATE TABLE t (a int4, b geometry, c geometry -- @type Geo from './g.ts'\n);\n", 't(a:int4!, b:geometry!, c:geometry!)', PG_OPTIONS),      schemaCase("CREATE TABLE users (\n  id INTEGER -- @type Users from './u.ts'\n);\n", 'users(id:INTEGER!)', sqlite),
    ],
    check: (os) => {
      const lack = "CREATE TABLE t (\n  a INTEGER, -- @type A from './a.ts'\n  b INTEGER, -- @type A from './b.ts'\n  ghost INTEGER -- @type G from './g.ts'\n);\n"
      const geo = "CREATE TABLE t (a int4, b geometry, c geometry -- @type Geo from './g.ts'\n);\n"
      const pNotInSchema = 'export type _problem0 = Problem<' + JSON.stringify(annotationMessage({ kind: 'typeNotInSchema', table: 't', column: 'ghost' })) + '>'
      const pTwoSources = 'export type _problem1 = Problem<' + JSON.stringify(annotationMessage({ kind: 'twoSources', name: 'A' })) + '>'
      const pColType = 'export type _problem0 = Problem<' + JSON.stringify(annotationMessage({ kind: 'columnType', table: 't', column: 'b', type: 'geometry' })) + '>'
      const pNameTaken = 'export type _problem0 = Problem<' + JSON.stringify(annotationMessage({ kind: 'typeNameTaken', name: 'Users' })) + '>'
      return expectJson('lacks and two files', view(os[0]?.transform, lack).split('\n'), [
        "import type { Fits, Problem } from '@exprtlabs/hyper-sql/check'",
        "import type { A } from './a.ts'",
        'export interface T {',
        '  a: Fits<A, boolean | bigint | number>',
        '  b: Fits<A, boolean | bigint | number>',
        '}',
        pNotInSchema,
        pTwoSources,
        'export {}',
        'verbatim "A" <- "A"',
        'verbatim "\'./a.ts\'" <- "\'./a.ts\'"',
        'verbatim "a" <- "a"',
        'verbatim "A" <- "A"',
        'verbatim "b" <- "b"',
        'verbatim "A" <- "A"',
        'atom ' + JSON.stringify(pNotInSchema) + ' <- "-- @type G from \'./g.ts\'"',
        'atom ' + JSON.stringify(pTwoSources) + ' <- "-- @type A from \'./b.ts\'"',
      ]) ?? expectJson('no TS type', view(os[1]?.transform, geo).split('\n'), [
        "import type { Problem } from '@exprtlabs/hyper-sql/check'",
        "import type { Geo } from './g.ts'",
        'export interface T {',
        '  a: number',
        '  b: unknown',
        '  c: Geo',
        '}',
        pColType,
        'export {}',
        'verbatim "Geo" <- "Geo"',
        'verbatim "\'./g.ts\'" <- "\'./g.ts\'"',
        'verbatim "a" <- "a"',
        'verbatim "b" <- "b"',
        'verbatim "c" <- "c"',
        'verbatim "Geo" <- "Geo"',
        'atom ' + JSON.stringify(pColType) + ' <- "b"',
      ]) ?? expectJson('name taken', (asString(get(os[2]?.transform, 'text')) ?? '').split('\n').slice(0, 7), [
        "import type { Fits, Problem } from '@exprtlabs/hyper-sql/check'",
        'export interface Users {',
        '  id: Fits<Users, boolean | bigint | number>',
        '}',
        pNameTaken,
        'export {}',
        '',
      ])
    },
  },
  {
    name: 'the types option int8 number and timestamp Date changes the base of every Postgres column and of count, as an annotation would; the defaults keep bigint and the server text',
    cases: [
      schemaCase('CREATE TABLE t (a int8 NOT NULL, at timestamptz, n int4 NOT NULL, d date);\n', 't(a:int8!, at:timestamptz, n:int4!, d:date)', PG_OPTIONS),
      schemaCase('CREATE TABLE t (a int8 NOT NULL, at timestamptz, n int4 NOT NULL, d date);\n', 't(a:int8!, at:timestamptz, n:int4!, d:date)', { ...PG_OPTIONS, types: { int8: 'number', timestamp: 'Date' } }),
    ],
    check: (os) => {
      const columns = (o: Outcome | undefined): string => (asString(get(o?.transform, 'text')) ?? '').split('\n').filter((l) => l.startsWith('  ')).map((l) => l.trim()).join(' | ')
      const count = (types: TypeMap): string => rowText(firstRow(typedStatement('SELECT count(*) AS n FROM users', 'postgres', '', '', types)))
      return expectJson('defaults', columns(os[0]), 'a: bigint | at: string | null | n: number | d: string | null') ??
        expectJson('option', columns(os[1]), 'a: number | at: Date | null | n: number | d: string | null') ??
        expectJson('count', [count(DEFAULT_MAP), count(typeMapOf({ int8: 'number', timestamp: 'Date' }, NO_DB_TYPES))], ['n: bigint', 'n: number'])
    },
  },
  {
    name: 'a Postgres enum column is the union of its labels from the lock (quoted), with | null when it may be NULL',
    cases: [schemaCase('CREATE TABLE t (m mood NOT NULL, n mood);\n', 't(m:mood!, n:mood)', PG_OPTIONS, { mood: { enum: ['sad', "it's ok"] } })],
    check: ([o]) => expectJson('schema', (asString(get(o?.transform, 'text')) ?? '').split('\n').filter((l) => l.startsWith('  ')), ["  m: 'sad' | 'it\\'s ok'", "  n: 'sad' | 'it\\'s ok' | null"]),
  },
  {
    name: 'a Postgres array column is an array of its element or NULL (an enum element too), an annotation may narrow it to T[], and an array of a type that the map does not know is unknown, with a Problem, like any unknown type',
    cases: [
      schemaCase(
        'CREATE TABLE t (a int4[] NOT NULL, -- @type number[]\n b mood[], c text[] NOT NULL, d point[] NOT NULL);\n',
        't(a:_int4!, b:_mood, c:_text!, d:_point!)',
        PG_OPTIONS,
        { mood: { enum: ['sad', 'ok'] }, _int4: { array: 'int4' }, _mood: { array: 'mood' }, _text: { array: 'text' }, _point: { array: 'point' } },
      ),
    ],
    check: ([o]) =>
      expectJson('schema', (asString(get(o?.transform, 'text')) ?? '').split('\n').filter((l) => l.startsWith('  ')), [
        '  a: Fits<number[], number[] | (number | null)[]>',
        "  b: ('sad' | 'ok' | null)[] | null",
        '  c: (string | null)[]',
        '  d: unknown',
      ]),
  },
  {
    name: 'an annotation may declare the listed conversions over its database type and no other: int8 as number, timestamp and timestamptz as Date, SQLite INTEGER as boolean or bigint',
    cases: [
      schemaCase('CREATE TABLE t (a int8 NOT NULL, -- @type number\n at timestamptz, -- @type Date\n s text NOT NULL -- @type Date\n);\n', 't(a:int8!, at:timestamptz, s:text!)', PG_OPTIONS),
    ],
    check: ([o]) =>
      expectJson('schema', (asString(get(o?.transform, 'text')) ?? '').split('\n').filter((l) => l.startsWith('  ')), ['  a: Fits<number, number | bigint>', '  at: Fits<Date, Date | string> | null', '  s: Fits<Date, string>']) ??
      expectJson('count', interfaces('-- @col n: number\nSELECT count(*) AS n FROM users', 'postgres', '', '').split('\n').slice(-5, -3), ['export interface QRow {', '  n: Fits<number, number | bigint>']),
  },
  {
    name: 'a Row has one member for each output column: a table column is S.T[column] with the nullability of its select item, an annotation is Fits over it, and a column that needs an annotation and has none is a Problem',
    cases: [],
    check: () =>
      expectJson('row', interfaces('-- @col n: number\nSELECT u.id, u.bio, p.author_id, count(*) AS n, u.name + 1 AS x FROM users u LEFT JOIN posts p ON p.author_id = u.id GROUP BY u.id, u.bio, p.author_id', 'sqlite', '', '').split('\n'), [
        "import type * as S from '../db/schema.sql'",
        "import type { Fits } from '@exprtlabs/hyper-sql/check'",
        'export interface QParams {',
        '}',
        'export interface QRow {',
        "  id: S.Users['id']",
        "  bio: S.Users['bio']",
        "  author_id: S.Posts['author_id'] | null",
        '  n: Fits<number, number>',
        '  x: unknown',
        '}',
        'export {}',
        'problem ' + annotateMessage('col', 'x', { kind: 'expression' }) + ' @u.name + 1 AS x',
      ]),
  },
  {
    name: 'a Params interface has one member for each parameter, keyed by the name of its first use: a /*if :p*/ parameter is optional and never null, a list is a ReadonlyArray, and an annotation is Fits over the solved type',
    cases: [],
    check: () =>
      expectJson('params', interfaces('SELECT u.id FROM users u WHERE u.name = :name /*if :bio*/ AND u.bio = :bio /*end*/ AND u.id IN (SELECT value FROM json_each(:ids)) LIMIT :limit', 'sqlite', '', '').split('\n'), [
        "import type * as S from '../db/schema.sql'",
        'export interface QParams {',
        "  name: S.Users['name']",
        "  bio?: NonNullable<S.Users['bio']>",
        "  ids: ReadonlyArray<S.Users['id']>",
        '  limit: number',
        '}',
        'export interface QRow {',
        "  id: S.Users['id']",
        '}',
        'export {}',
        '',
      ]) ??
      expectJson('annotation', interfaces("-- @import { Slug } from './slug.ts'\n-- @param name: Slug\nSELECT u.id FROM users u WHERE u.name = :name", 'sqlite', '', '').split('\n').slice(0, 5), [
        "import type * as S from '../db/schema.sql'",
        "import type { Fits } from '@exprtlabs/hyper-sql/check'",
        "import type { Slug } from './slug.ts'", // @import is copied after import type
        'export interface QParams {',
        "  name: Fits<Slug, S.Users['name']>",
      ]),
  },
  {
    name: 'the lock reader reads tables, statements with columns or forms, and parameters, and names the place where a text is not a lock',
    cases: [{ ...base, files: { '/p/sql.lock': '[]' }, transform: { fileName: '/p/q.sql', content: 'SELECT 1\n' } }],
    check: ([o]) => {
      const ok = readLock('{"schemaHash":"s","tables":{"t":[{"name":"a","type":"INTEGER","notNull":true,"hasDefault":false,"origin":{"table":"u","column":"b"}}]},"queries":{"q.sql":{"hash":"h","params":[{"name":"p","type":"int4"}],"columns":[{"name":"a","table":"t","column":"a","type":"INTEGER"},{"name":"n","table":null,"column":null,"type":null}]},"q.sql#x":{"hash":"g","forms":[{"flags":[true],"columns":[]}]}},"types":{"mood":{"enum":["a"]},"_mood":{"array":"mood"}}}')
      const got = ok.kind === 'ok' ? { ...ok.lock, statements: [...ok.lock.statements.entries()], types: [...ok.lock.types.entries()] } : ok
      const why = (text: string): string => { const r = readLock(text); return r.kind === 'bad' ? r.why : 'read' }
      return expectJson('lock', got, {
        schemaHash: 's',
        tables: [{ name: 't', columns: [{ name: 'a', type: 'INTEGER', notNull: true, hasDefault: false, origin: { table: 'u', column: 'b' } }] }],
        statements: [
          ['q.sql', { hash: 'h', lock: { forms: [{ flags: none, columns: [{ name: 'a', origin: { table: 't', column: 'a' }, type: 'INTEGER' }, { name: 'n' }] }], params: [{ name: 'p', type: 'int4' }] } }],
          ['q.sql#x', { hash: 'g', lock: { forms: [{ flags: [true], columns: none }], params: none } }],
        ],
        types: [['mood', { kind: 'enum', labels: ['a'] }], ['_mood', { kind: 'array', element: 'mood' }]],
      }) ??
        expectJson('why', [why('{'), why('[]'), why('{"schemaHash":"s","tables":{"t":[{"name":"a","type":"INT"}]},"queries":{}}'), why('{"schemaHash":"s","tables":{},"queries":{"q":{"hash":"h"}}}'), why('{"schemaHash":"s","tables":{},"queries":{},"types":{"x":{}}}')], ['not JSON', 'the file is not an object', 'tables.t[0] needs notNull and hasDefault as true or false', 'queries.q.columns is not an array', 'types.x.array is not a string']) ??
        expectJson('transform', unreadable(o, 'SELECT 1\n'), [[[badLockMessage('sql.lock', 'the file is not an object'), 'SELECT 1']], ['q']])
    },
  },
  {
    name: 'a query file exports a function, Params and Row named by its file; @one gives Row or undefined',
    cases: [queryCase(Q_BY_EMAIL, '/p/src/user-by-email.sql', [['src/user-by-email.sql', 0, { columns: [{ name: 'id', table: 'users', column: 'id', type: 'INTEGER' }, { name: 'name', table: 'users', column: 'name', type: 'TEXT' }] }]])],
    check: ([o]) => expectJson('module', lines(o), [
      "import type * as S from '../db/schema.sql'",
      "import { defineQuery, int, text } from '@exprtlabs/hyper-sql'",
      "import type { QueryOptions, SqlDb } from '@exprtlabs/hyper-sql/check'",
      'export interface UserByEmailParams {',
      '  email: S.Users[\'email\']',
      '}',
      'export interface UserByEmailRow {',
      '  id: S.Users[\'id\']',
      '  name: S.Users[\'name\']',
      '}',
      "const sql_userByEmail = defineQuery('src/user-by-email.sql', 'SELECT id, name FROM users WHERE email = ?1', false, false)",
      'export function userByEmail(db: SqlDb, p: UserByEmailParams, options?: QueryOptions): UserByEmailRow | undefined {',
      '  const q = sql_userByEmail',
      '  const r = db.one(q, [p.email], options)',
      '  if (r === undefined) return undefined',
      '  return {',
      "    id: int(r[0], q, 'id'),",
      "    name: text(r[1], q, 'name'),",
      '  }',
      '}',
      'export {}',
      '',
    ]),
  },
  {
    name: 'a column whose schema annotation has the check form is read with json and bound with bindJson; the module imports the check function from the path of the annotation, moved to the query file\'s folder',
    cases: [{ ...queryCase(Q_BIO, '/p/src/bio.sql', [['src/bio.sql', 0, { columns: [{ name: 'bio', table: 'users', column: 'bio', type: 'TEXT' }] }]]), files: { '/p/sql.lock': lockOf(SCHEMA_USERS, 'sqlite', USERS, {}), '/p/db/schema.sql': SCHEMA_BIO } }],
    check: ([o]) => expectJson('module', lines(o).filter((l) => l.startsWith('import { isBio') || l.includes('Json(') || l.includes('json')), [
      "import { bindJson, defineQuery, jsonOrNull } from '@exprtlabs/hyper-sql'",
      "import { isBio as sql_check0 } from './bio.ts'", // '../src/bio.ts' from db/schema.sql
      "  const rows = db.all(q, [bindJson(p.bio, q, 'bio', sql_check0)], options)",
      "    bio: jsonOrNull(r[0], q, 'bio', sql_check0),",
    ]),
  },
  {
    name: 'a union of string labels is read with label, from the @col annotation or from the schema annotation of the column, and a conversion that the schema annotation declares is read and bound as the conversion',
    cases: [{ ...queryCase(Q_LABELS, '/p/src/q.sql', [['src/q.sql', 0, { columns: [{ name: 'id', table: 'users', column: 'id', type: 'INTEGER' }, { name: 'email', table: 'users', column: 'email', type: 'TEXT' }, { name: 'n', table: 'users', column: 'name', type: 'TEXT' }] }]]), files: { '/p/sql.lock': lockOf(SCHEMA_USERS, 'sqlite', USERS, {}), '/p/db/schema.sql': SCHEMA_LABELS } }],
    check: ([o]) => expectJson('reads', lines(o).filter((l) => l.includes('r[') || l.includes('db.')), [
      "  const r = db.one(q, [bindBool(p.id, q, 'id')], options)",
      "    id: bool(r[0], q, 'id') as QRow['id'],",
      "    email: label(r[1], q, 'email', ['a', 'b']),",
      "    n: labelOrNull(r[2], q, 'n', ['x', 'y']),",
    ]),
  },
  {
    name: 'a read that is cast to a Row member, and a plain bind of a type that the annotation\'s words do not name, get a check at the type of their annotation (the select item or the first use with no annotation): Proves for a read (the type itself or a brand over it), Takes for a bind (what the column takes, or a type under it); a JSON read under a query annotation is checked against the check function\'s type',
    cases: [
      queryCase(Q_HIDES, '/p/src/q.sql', [['src/q.sql', 0, { columns: [{ name: 'id', table: 'users', column: 'id', type: 'INTEGER' }, { name: 'bio', table: 'users', column: 'bio', type: 'TEXT' }] }]]),
      { ...queryCase(Q_BIO_ANNOTATION, '/p/src/bio.sql', [['src/bio.sql', 0, { columns: [{ name: 'bio', table: 'users', column: 'bio', type: 'TEXT' }] }]]), files: { '/p/sql.lock': lockOf(SCHEMA_USERS, 'sqlite', USERS, {}), '/p/db/schema.sql': SCHEMA_BIO } },
    ],
    check: ([o, json]) => {
      const proof = (check: string, n: number, value: string, own: string, at: string): string =>
        'atom ' + JSON.stringify('export type _proof' + String(n) + ' = Problem<' + check + '<' + value + ', ' + own + ', ' + JSON.stringify(annotationMessage({ kind: 'unproven' })) + '>>') + ' <- ' + JSON.stringify(at)
      const proofs = (out: Outcome | undefined, sql: string): string[] => view(out?.transform, sql).split('\n').filter((l) => l.startsWith('atom "export type _proof'))
      return expectJson('checks', proofs(o, Q_HIDES), [
        proof('Takes', 0, "QParams['id']", 'number', 'UserId'),
        proof('Proves', 1, "QRow['id']", 'number', 'UserId'),
        proof('Proves', 2, "QRow['bio']", 'string', 'Bio | null'),
      ]) ?? expectJson('json', proofs(json, Q_BIO_ANNOTATION), [proof('Proves', 0, "BioRow['bio']", 'Checked<typeof sql_check0>', 'Bio | null')])
    },
  },
  {
    name: 'a statement with a flag has one overload for each form and a last one for a boolean flag, over one defineForms call',
    cases: [queryCase(Q_FLAG, '/p/src/list.sql', [['src/list.sql', 0, { forms: [{ flags: [false], columns: [{ name: 'id', table: 'users', column: 'id', type: 'INTEGER' }] }, { flags: [true], columns: [{ name: 'id', table: 'users', column: 'id', type: 'INTEGER' }, { name: 'name', table: 'users', column: 'name', type: 'TEXT' }] }] }]])],
    check: ([o]) => expectJson('signatures', lines(o).filter((l) => l.startsWith('export function') || l.startsWith('const sql_') || l.startsWith('  const f =')), [
      "const sql_list = defineForms('src/list.sql', 'sqlite', [",
      'export function list(db: SqlDb, p: ListParams & { names?: false }, options?: QueryOptions): readonly ListRow0[]',
      'export function list(db: SqlDb, p: ListParams & { names: true }, options?: QueryOptions): readonly ListRow1[]',
      'export function list(db: SqlDb, p: ListParams, options?: QueryOptions): readonly ListRow0[] | readonly ListRow1[] {',
      '  const f = sql_list.form([p.names === true], [p.order])',
    ]),
  },
  {
    name: 'an annotation that names no column or no parameter, and @one on a statement that changes data, are Problems',
    cases: [queryCase(Q_ANNOTATIONS, '/p/src/rm.sql', [['src/rm.sql', 0, { columns: [{ name: 'id', table: 'users', column: 'id', type: 'INTEGER' }] }]])],
    check: ([o]) => expectJson('problems', problems(o, Q_ANNOTATIONS), [
      [annotationMessage({ kind: 'oneOnDml' }), '-- @one'],
      [annotationMessage({ kind: 'noParam', name: 'mail', statement: 'rm' }), '-- @param mail: string'],
      [annotationMessage({ kind: 'noColumn', name: 'titel', statement: 'rm' }), '-- @col titel: string'],
    ]),
  },
  {
    name: 'a Postgres statement is an async function over PgDb that gives a promise: @exec gives { changes: number }, @one gives the row or undefined, the overloads of flags give a promise',
    cases: [pgCase(Q_PG, '/p/src/q.sql', [
      ['src/q.sql#rename', 0, { columns: [], params: [{ name: 'name', type: 'text' }, { name: 'id', type: 'int8' }] }],
      ['src/q.sql#byId', 1, { columns: [PG_ID, PG_NAME], params: [{ name: 'id', type: 'int8' }] }],
      ['src/q.sql#some', 2, { forms: [{ flags: [false], columns: [PG_ID] }, { flags: [true], columns: [PG_ID, PG_NAME] }], params: [] }],
    ])],
    check: ([o]) => expectJson('functions', lines(o).filter((l) => l.includes('function ') || l.includes('db.')), [
      'export async function rename(db: PgDb, p: RenameParams, options?: QueryOptions): Promise<{ changes: number }> {',
      '  return await db.run(q, [p.name, p.id], options)',
      'export async function byId(db: PgDb, p: ByIdParams, options?: QueryOptions): Promise<ByIdRow | undefined> {',
      '  const r = await db.one(q, [p.id], options)',
      'export function some(db: PgDb, p: SomeParams & { names?: false }, options?: QueryOptions): Promise<readonly SomeRow0[]>',
      'export function some(db: PgDb, p: SomeParams & { names: true }, options?: QueryOptions): Promise<readonly SomeRow1[]>',
      'export async function some(db: PgDb, p: SomeParams, options?: QueryOptions): Promise<readonly SomeRow0[] | readonly SomeRow1[]> {',
      '  const rows = await db.all(q, f.params.map((name): SqlValue => {',
    ]),
  },
  {
    name: 'a Postgres array parameter of text, compared with a text[] column, binds as one array literal and is typed as the column is, (string | null)[]; an array of jsonb has no bind as a parameter and no read as a column: each is a Problem that names the way around, and the function stays typed; an array of text has a read',
    cases: [pgCase(Q_PG_TAGS, '/p/src/q.sql', [['src/q.sql#tagsOf', 0, { columns: [PG_ID, { name: 'tags', table: 'users', column: 'tags', type: '_text' }, { name: 'docs', table: null, column: null, type: '_jsonb' }], params: [{ name: 'tags', type: '_text' }, { name: 'docs', type: '_jsonb' }] }]])],
    check: ([o]) => expectJson('problems', problems(o, Q_PG_TAGS), [
      [annotationMessage({ kind: 'noRead', target: 'col', name: 'docs' }), 'to_jsonb(tags) AS docs'],
      [annotationMessage({ kind: 'noRead', target: 'param', name: 'docs' }), ':docs'],
    ]) ?? expectJson('binds', lines(o).filter((l) => l.startsWith('  tags:') || l.includes('db.all(q')), [
      "  tags: NonNullable<S.Users['tags']>",
      "  tags: S.Users['tags']",
      "  const rows = await db.all(q, [bindArray(p.tags, q, 'tags'), unreadable(q, 'parameter docs')], options)",
    ]),
  },
  {
    name: 'a Postgres array column reads through pgCells with the read of its element type and the cell that the type gives; an annotation T[] makes the element read refuse NULL, and the annotation that the read proves needs no cast',
    cases: [pgCase(Q_PG_ARRAYS, '/p/src/q.sql', [['src/q.sql#plain', 0, { columns: [PG_TAGS], params: [] }], ['src/q.sql#narrowed', 1, { columns: [PG_TAGS], params: [] }], ['src/q.sql#listed', 2, { columns: [PG_TAGS], params: [] }], ['src/q.sql#frozen', 3, { columns: [PG_TAGS], params: [] }]])],
    check: ([o]) => expectJson('problems', problems(o, Q_PG_ARRAYS), []) ?? expectJson('reads', lines(o).filter((l) => l.startsWith('    tags:')), [
      "    tags: (pgCellsOrNull(r[0], q, 'tags', 'text')?.map((item) => textOrNull(item, q, 'tags')) ?? null),",
      "    tags: (pgCellsOrNull(r[0], q, 'tags', 'text')?.map((item) => text(item, q, 'tags')) ?? null),",
      "    tags: (pgCellsOrNull(r[0], q, 'tags', 'text')?.map((item) => textOrNull(item, q, 'tags')) ?? null),",
      "    tags: (pgCellsOrNull(r[0], q, 'tags', 'text')?.map((item) => textOrNull(item, q, 'tags')) ?? null) as FrozenRow['tags'],",
    ]),
  },
  {
    name: 'a statement that changes data and has no RETURNING is @exec unless an annotation says @many; with RETURNING it is @many',
    cases: [queryCase(Q_EXEC, '/p/src/q.sql', [['src/q.sql#purge', 0, { columns: [] }], ['src/q.sql#gone', 1, { columns: [{ name: 'id', table: 'users', column: 'id', type: 'INTEGER' }] }], ['src/q.sql#keep', 2, { columns: [] }]])],
    check: ([o]) => expectJson('functions', lines(o).filter((l) => l.startsWith('export function') || l.startsWith('  return db.run')), [
      'export function purge(db: SqlDb, p: PurgeParams, options?: QueryOptions): { changes: number; lastInsertRowid: number | bigint } {',
      '  return db.run(q, [p.id], options)',
      'export function gone(db: SqlDb, p: GoneParams, options?: QueryOptions): GoneRow[] {',
      'export function keep(db: SqlDb, p: KeepParams, options?: QueryOptions): KeepRow[] {',
    ]),
  },
  {
    name: 'a statement whose shape cannot be read has its shape Problem only: its @param and @col annotations are not checked against names that were never found',
    cases: [queryCase(Q_BAD, '/p/src/q.sql', [['src/q.sql', 0, { columns: [] }]])],
    check: ([o]) => expectJson('problems', problems(o, Q_BAD), [[shapeMessage({ kind: 'nestedJoin' }), 'ON']]),
  },
  {
    name: 'a statement that the lock changed since the pull is one stale Problem at line 1; a statement the lock lacks is stale too',
    cases: [
      { ...queryCase(Q_BY_EMAIL, '/p/src/q.sql', [['src/q.sql', 0, { columns: [] }]]), transform: { fileName: '/p/src/q.sql', content: Q_CHANGED } },
      queryCase(Q_BY_EMAIL, '/p/src/other.sql', []),
    ],
    check: ([a, b]) => expectJson('changed', problems(a, Q_CHANGED), [[STALE_MESSAGE, '-- @one']]) ?? expectJson('missing', problems(b, Q_BY_EMAIL).map((p) => p[0]), [STALE_MESSAGE]),
  },
  {
    name: 'named statements each export their own names; a name that is no export name is one Problem',
    cases: [
      queryCase(Q_NAMED, '/p/src/q.sql', [['src/q.sql#first', 0, { columns: [] }], ['src/q.sql#aB', 1, { columns: [] }]]),
      queryCase(Q_BY_EMAIL, '/p/src/delete.sql', [['src/delete.sql', 0, { columns: [] }]]),
      queryCase(Q_FITS, '/p/src/q.sql', [['src/q.sql#Fits', 0, { columns: [] }]]),
    ],
    check: ([a, b, c]) => expectJson('named', lines(a).filter((l) => l.startsWith('export function')), [
      'export function first(db: SqlDb, p: FirstParams, options?: QueryOptions): FirstRow[] {',
      'export function aB(db: SqlDb, p: ABParams, options?: QueryOptions): ABRow[] {',
    ]) ?? expectJson('reserved', problems(b, Q_BY_EMAIL).map((p) => p[0]), [annotationMessage({ kind: 'exportName', name: 'delete' })]) ?? expectJson('imported', problems(c, Q_FITS).map((p) => p[0]), [annotationMessage({ kind: 'exportName', name: 'Fits' })]),
  },
  {
    name: 'spans map the annotation, the column key, the parameter key and the function to their SQL position',
    cases: [queryCase(Q_SPANS, '/p/src/q.sql', [['src/q.sql', 0, { columns: [{ name: 'id', table: 'users', column: 'id', type: 'INTEGER' }, { name: 'n', table: null, column: null, type: 'INTEGER' }] }]])],
    check: ([o]) => expectJson('spans', view(o?.transform, Q_SPANS).split('\n').filter((l) => l.startsWith('verbatim') || l.startsWith('atom')), [
      'verbatim "id" <- "id"', // the parameter key, from :id
      'verbatim "number" <- "number"', // the @param annotation
      'verbatim "id" <- "id"', // the Row key, from the id of u.id
      'verbatim "n" <- "n"', // the Row key, from the alias
      'verbatim "number" <- "number"', // the @col annotation
      'atom "q" <- "-- @one"', // the function, at line 1 of the file
      'atom ' + JSON.stringify("export type _proof0 = Problem<Takes<QParams['id'], number, " + JSON.stringify(annotationMessage({ kind: 'unproven' })) + '>>') + ' <- "number"', // the check of the bind, at the @param annotation
    ]),
  },
  {
    name: 'an unreadable query file exports the names that it would have: each -- @name, else its file name; a name that cannot be an export is left out',
    cases: [
      { ...base, transform: { fileName: '/p/q.sql', content: "-- @name a\n-- @name delete\n-- @name b_c\nSELECT 'x" } },
      { ...base, transform: { fileName: '/p/user-by-id.sql', content: "SELECT 'x" } },
    ],
    check: ([a, b]) => expectJson('named', unreadable(a, "-- @name a\n-- @name delete\n-- @name b_c\nSELECT 'x")[1], ['a', 'b_c']) ?? expectJson('file', unreadable(b, "SELECT 'x")[1], ['userById']),
  },
  {
    name: 'the message list holds each message once, with distinct codes and coded prefixes, and only the messages that the spec table gives with no fix name none',
    cases: [],
    check: () => {
      const all = [...MESSAGES, ...PULL_MESSAGES]
      return expectJson('distinct codes', all.length, new Set(all.map((m) => m.code)).size)
        ?? expectJson('coded prefix', all.filter((m) => !m.text.startsWith(errorCode(m.code) + ': ')).map((m) => m.id), none)
        ?? expectJson('distinct', MESSAGES.length, new Set(MESSAGES.map((m) => m.text)).size)
        ?? expectJson('no fix part', MESSAGES.map((m) => m.text.slice(errorCode(m.code).length + 2)).filter((m) => !m.includes(': ')), [
          'dialect is required and must be "sqlite" or "postgres"',
          'schema must be a file path, for example "db/schema.sql"',
          'lock must be a file path, for example "sql.lock"',
          'unknown annotation @colm',
          'second result annotation',
          'second statement named x',
          'second annotation for column x',
          'annotation before the first @name',
          'no column x in q',
          'no parameter :x in q',
        ])
    },
  },
  {
    name: 'the SQL that a form sends numbers its parameters densely, and a sort that is not named sends its first choice',
    cases: [base],
    check: () => {
      const tokens = tokensOf('SELECT id FROM users WHERE a = :a /*if :b*/ AND b = :b /*end*/ AND c = :c /*on :f*/ AND d = :a /*end*/ ORDER BY /*sort :o x = id DESC | y = name*/ id DESC /*end*/', 'sqlite')
      const pieces = sqlPieces('sqlite', tokens)
      const at = (values: string[], flags: string[], sorts: [string, string][]): string => {
        const r = renderSql('sqlite', pieces, { values, flags, sorts: new Map(sorts) })
        return r.text + ' | ' + r.params.join(',')
      }
      return expectJson('forms', [at([], [], []), at(['b'], ['f'], [['o', 'y']])], [
        'SELECT id FROM users WHERE a = ?1 AND c = ?2 ORDER BY id DESC | a,c',
        'SELECT id FROM users WHERE a = ?1 AND b = ?2 AND c = ?3 AND d = ?1 ORDER BY name | a,b,c',
      ])
    },
  },
  {
    name: 'an error in the virtual text is placed in the source: the same text in a verbatim span, the whole atom, and the end of the span before for raw text',
    cases: [],
    check: () => {
      const m = new VirtualModule('abcde', undefined) // virtual text: A:abc|XYZ\n
      m.body.raw('A:')
      m.body.verbatim({ start: 0, length: 3 })
      m.body.raw('|')
      m.body.atom('XYZ', { start: 3, length: 2 })
      m.body.raw('\n')
      const spans = m.output().mappings
      return expectJson('places', [[0, 1], [3, 1], [3, 9], [5, 1], [7, 1], [9, 1]].map(([start = 0, length = 0]) => originalPlace(spans, start, length)), [
        { start: 0, length: 0 }, { start: 1, length: 1 }, { start: 1, length: 2 }, { start: 3, length: 0 }, { start: 3, length: 2 }, { start: 5, length: 0 },
      ])
    },
  },
  {
    name: 'Query.writes is emitted at compile time for DML, CTE DML, SELECT FOR UPDATE/SHARE, and -- @write, while pure SELECT with write words in strings stays false; quantified ANY/SOME/ALL comparison operators type array params',
    cases: [
      pgCase(
        [
          '-- @name pureRead',
          "SELECT id FROM users WHERE name <> 'DELETE FROM users' AND name < ALL(:namesA) AND name = SOME(:namesB)",
          '-- @name lockRow',
          'SELECT id FROM users WHERE id = :id FOR NO KEY UPDATE',
          '-- @name lockShare',
          'SELECT id FROM users WHERE id = :id FOR SHARE',
          '-- @name nestedLock',
          'SELECT id FROM (SELECT id FROM users WHERE id = :id FOR UPDATE SKIP LOCKED) t',
          '-- @name annotatedWrite',
          '-- @write',
          'SELECT id FROM users WHERE id = :id',
          '-- @name cteWrite',
          '-- @many',
          'WITH u AS (UPDATE users SET name = :name WHERE id = :id RETURNING id) SELECT id FROM u',
          '-- @name dynamicWrite',
          'UPDATE users SET /*if :name*/ name = :name, /*end*/ id = id WHERE id = :id',
        ].join('\n'),
        '/p/src/writes.sql',
        [
          ['src/writes.sql#pureRead', 0, { columns: [PG_ID], params: [{ name: 'namesA', type: '_text' }, { name: 'namesB', type: '_text' }] }],
          ['src/writes.sql#lockRow', 1, { columns: [PG_ID], params: [{ name: 'id', type: 'int8' }] }],
          ['src/writes.sql#lockShare', 2, { columns: [PG_ID], params: [{ name: 'id', type: 'int8' }] }],
          ['src/writes.sql#nestedLock', 3, { columns: [PG_ID], params: [{ name: 'id', type: 'int8' }] }],
          ['src/writes.sql#annotatedWrite', 4, { columns: [PG_ID], params: [{ name: 'id', type: 'int8' }] }],
          ['src/writes.sql#cteWrite', 5, { columns: [PG_ID], params: [{ name: 'name', type: 'text' }, { name: 'id', type: 'int8' }] }],
          ['src/writes.sql#dynamicWrite', 6, { columns: [], params: [{ name: 'name', type: 'text' }, { name: 'id', type: 'int8' }] }],
        ],
      ),
    ],
    check: ([o]) => {
      const defs = lines(o).filter((l) => l.startsWith('const sql_') || l.endsWith('], true)'))
      const params = lines(o).filter((l) => l.startsWith('  namesA:') || l.startsWith('  namesB:'))
      return expectJson('defs', defs, [
        "const sql_pureRead = defineQuery('src/writes.sql#pureRead', 'SELECT id FROM users WHERE name <> \\'DELETE FROM users\\' AND name < ALL($1) AND name = SOME($2)')",
        "const sql_lockRow = defineQuery('src/writes.sql#lockRow', 'SELECT id FROM users WHERE id = $1 FOR NO KEY UPDATE', true)",
        "const sql_lockShare = defineQuery('src/writes.sql#lockShare', 'SELECT id FROM users WHERE id = $1 FOR SHARE', true)",
        "const sql_nestedLock = defineQuery('src/writes.sql#nestedLock', 'SELECT id FROM (SELECT id FROM users WHERE id = $1 FOR UPDATE SKIP LOCKED) t', true)",
        "const sql_annotatedWrite = defineQuery('src/writes.sql#annotatedWrite', 'SELECT id FROM users WHERE id = $1', true)",
        "const sql_cteWrite = defineQuery('src/writes.sql#cteWrite', 'WITH u AS (UPDATE users SET name = $1 WHERE id = $2 RETURNING id) SELECT id FROM u', true)",
        "const sql_dynamicWrite = defineForms('src/writes.sql#dynamicWrite', 'postgres', [",
        '], true)',
      ]) ?? expectJson('params', params, [
        "  namesA: ReadonlyArray<NonNullable<S.Users['name']>>",
        "  namesB: ReadonlyArray<NonNullable<S.Users['name']>>",
      ])
    },
  },
  {
    name: 'columnCase "camel" maps snake_case output columns to camelCase in Row and decoder, preserves camelCase aliases and edge underscores, and reports mapped collisions',
    cases: [
      (() => {
        const schema = 'CREATE TABLE items (user_id bigint NOT NULL, created_date text NOT NULL, _internal_id text NOT NULL, trailing_ text NOT NULL);\n'
        const sql = [
          '-- @name list',
          'SELECT user_id, created_date, _internal_id, trailing_, created_date AS "wfError" FROM items',
          '-- @name collide',
          'SELECT user_id, created_date AS "userId" FROM items',
        ].join('\n')
        const stmts = readQueryFile(tokensOf(sql, 'postgres')).statements
        const noParams: readonly { readonly name: string; readonly type: string }[] = []
        const lock = lockOf(schema, 'postgres', 'items(user_id:int8!, created_date:text!, _internal_id:text!, trailing_:text!)', {
          'src/camel.sql#list': {
            hash: sqlHash(HASH_HOST, stmts[0]?.tokens ?? []),
            columns: [
              { name: 'user_id', table: 'items', column: 'user_id', type: 'int8' },
              { name: 'created_date', table: 'items', column: 'created_date', type: 'text' },
              { name: '_internal_id', table: 'items', column: '_internal_id', type: 'text' },
              { name: 'trailing_', table: 'items', column: 'trailing_', type: 'text' },
              { name: 'wfError', table: 'items', column: 'created_date', type: 'text' },
            ],
            params: noParams,
          },
          'src/camel.sql#collide': {
            hash: sqlHash(HASH_HOST, stmts[1]?.tokens ?? []),
            columns: [
              { name: 'user_id', table: 'items', column: 'user_id', type: 'int8' },
              { name: 'userId', table: 'items', column: 'created_date', type: 'text' },
            ],
            params: noParams,
          },
        })
        return {
          ...base,
          options: { ...PG_OPTIONS, columnCase: 'camel' },
          files: { '/p/db/schema.sql': schema, '/p/sql.lock': lock },
          transform: { fileName: '/p/src/camel.sql', content: sql },
        }
      })(),
    ],
    check: ([o]) => {
      const full = lines(o).join('\n')
      const listProps = lines(o).filter((l) => /^\s+(userId|createdDate|_internalId|trailing_|wfError):/.test(l))
      return expectJson('mapped props in Row and decoder', listProps, [
        "  userId: S.Items['user_id']",
        "  createdDate: S.Items['created_date']",
        "  _internalId: S.Items['_internal_id']",
        "  trailing_: S.Items['trailing_']",
        "  wfError: S.Items['created_date']",
        "    userId: bigint(r[0], q, 'user_id'),",
        "    createdDate: text(r[1], q, 'created_date'),",
        "    _internalId: text(r[2], q, '_internal_id'),",
        "    trailing_: text(r[3], q, 'trailing_'),",
        "    wfError: text(r[4], q, 'wfError'),",
        "  userId: S.Items['user_id']",
        "    userId: bigint(r[0], q, 'user_id'),",
      ]) ?? (full.includes('HSQL5005: two output columns are named userId') ? undefined : 'missing HSQL5005 collision error in:\n' + full)
    },
  },
  {
    name: 'SQLite queries emit readBigInts: false only for read-only queries with safe output columns, and omit it for @col bigint, ANY, writes, or @exec',
    cases: [
      (() => {
        const schema = 'CREATE TABLE items (id INTEGER PRIMARY KEY, n INTEGER NOT NULL, raw ANY NOT NULL) STRICT;\n'
        const sql = [
          '-- @name fastRead',
          'SELECT id, n FROM items WHERE id = :id',
          '-- @name bigRead',
          '-- @col n: bigint',
          'SELECT id, n FROM items WHERE id = :id',
          '-- @name anyRead',
          'SELECT id, raw FROM items WHERE id = :id',
          '-- @name writeExec',
          'INSERT INTO items (n, raw) VALUES (:n, :raw)',
          '-- @name writeReturning',
          'INSERT INTO items (n, raw) VALUES (:n, :raw) RETURNING id, n',
        ].join('\n')
        const stmts = queryFile(sql).statements
        const noCols: LockColumn[] = []
        const lock = lockOf(schema, 'sqlite', 'items(id:INTEGER!=, n:INTEGER!, raw:ANY!)', {
          'src/big.sql#fastRead': { hash: sqlHash(HASH_HOST, stmts[0]?.tokens ?? []), columns: [{ name: 'id', table: 'items', column: 'id', type: 'INTEGER' }, { name: 'n', table: 'items', column: 'n', type: 'INTEGER' }] },
          'src/big.sql#bigRead': { hash: sqlHash(HASH_HOST, stmts[1]?.tokens ?? []), columns: [{ name: 'id', table: 'items', column: 'id', type: 'INTEGER' }, { name: 'n', table: 'items', column: 'n', type: 'INTEGER' }] },
          'src/big.sql#anyRead': { hash: sqlHash(HASH_HOST, stmts[2]?.tokens ?? []), columns: [{ name: 'id', table: 'items', column: 'id', type: 'INTEGER' }, { name: 'raw', table: 'items', column: 'raw', type: 'ANY' }] },
          'src/big.sql#writeExec': { hash: sqlHash(HASH_HOST, stmts[3]?.tokens ?? []), columns: noCols },
          'src/big.sql#writeReturning': { hash: sqlHash(HASH_HOST, stmts[4]?.tokens ?? []), columns: [{ name: 'id', table: 'items', column: 'id', type: 'INTEGER' }, { name: 'n', table: 'items', column: 'n', type: 'INTEGER' }] },
        })
        return { ...base, files: { '/p/db/schema.sql': schema, '/p/sql.lock': lock }, transform: { fileName: '/p/src/big.sql', content: sql } }
      })(),
    ],
    check: ([o]) => expectJson('defs', lines(o).filter((l) => l.startsWith('const sql_')), [
      "const sql_fastRead = defineQuery('src/big.sql#fastRead', 'SELECT id, n FROM items WHERE id = ?1', false, false)",
      "const sql_bigRead = defineQuery('src/big.sql#bigRead', 'SELECT id, n FROM items WHERE id = ?1')",
      "const sql_anyRead = defineQuery('src/big.sql#anyRead', 'SELECT id, raw FROM items WHERE id = ?1')",
      "const sql_writeExec = defineQuery('src/big.sql#writeExec', 'INSERT INTO items (n, raw) VALUES (?1, ?2)', true)",
      "const sql_writeReturning = defineQuery('src/big.sql#writeReturning', 'INSERT INTO items (n, raw) VALUES (?1, ?2) RETURNING id, n', true)",
    ]),
  },
]

export interface Report {
  readonly total: number
  readonly failures: readonly string[]
}

export function runRows(table: readonly Row[]): Report {
  const failures: string[] = []
  for (const row of table) {
    const failure = row.check(row.cases.map(exchange))
    if (failure !== undefined) failures.push(row.name + ': ' + failure)
  }
  return { total: table.length, failures }
}
