// The pull test table. Each row is one rule of the spec (#mapper "The pull" and #portable).
// A row in `rows` runs on any Host, so it also runs natively; a row in `sqliteRows` needs a real SQLite from the host,
// which only the Node runner gives (test/run.js). Pure: no node:* import, so it builds under HyperTS strict.
import type { Host, SqliteDatabase } from '../src/host.ts'
import { lex } from '../src/mapper/lexer.ts'
import type { LockColumn, LockOrigin, LockTableColumn, LockType } from '../src/mapper/lock.ts'
import { readQueryFile } from '../src/mapper/statements.ts'
import { COVERS_ALL, sqlFiles } from '../src/pull/files.ts'
import { notStrictMessage, problemLine, queryErrorMessage } from '../src/pull/messages.ts'
import type { Lock, LockStatement } from '../src/mapper/lockfile.ts'
import { readLock } from '../src/mapper/lockfile.ts'
import { STALE_MESSAGE, coded, noLockMessage, optionProblem, partMessage } from '../src/mapper/problems.ts'
import type { MapperOptions } from '../src/mapper/protocol.ts'
import { DEFAULT_TYPES } from '../src/mapper/typemap.ts'
import { plan } from '../src/pull/cli.ts'
import { readProjectOptions, stripJsonc } from '../src/pull/project.ts'
import { lockText } from '../src/pull/lockwrite.ts'
import { checkLock, pullSqlite } from '../src/pull/pull.ts'
import { fakeSha256 } from './fake-sha.ts'
import { memoryFiles } from '../playground/src/files.ts'
import { prepareStatement } from '../src/pull/prepare.ts'
import { GEN_IMPORT_EXTENSIONLESS, emit, genHeader, moduleOfFile } from '../src/pull/virtual.ts'
import type { Opened } from '../src/pull/virtual.ts'
import type { Prepared } from '../src/pull/prepare.ts'
import { readTables } from '../src/pull/tables.ts'

export interface Row {
  readonly name: string
  // The failure message, or undefined when the row holds.
  readonly check: () => string | undefined
}

// A row that needs a SQLite database: `open` gives one in memory.
export interface SqliteRow {
  readonly name: string
  readonly check: (open: () => SqliteDatabase) => string | undefined
}

// An empty list with its type (a bare [] in an argument has none, and the build refuses it).
const NONE: readonly string[] = []

function same(what: string, got: unknown, want: unknown): string | undefined {
  const [g, w] = [JSON.stringify(got), JSON.stringify(want)]
  return g === w ? undefined : what + ': got ' + String(g) + ', want ' + w
}

// A Host over files in memory (playground/src/files.ts), with the stand-in SHA-256. Its SQLite is `open` (a database in
// memory, whatever the path), or none.
export function memoryHost(files: Map<string, string>, open: (() => SqliteDatabase) | undefined): Host {
  return {
    ...memoryFiles(files),
    sha256: fakeSha256,
    write: () => {},
    openSqlite: () => open?.(),
    connect: () => Promise.reject(new Error('no socket in a memory host')),
    randomBytes: () => { throw new Error('no random source in a memory host') },
    env: () => undefined,
  }
}

const OPTIONS: MapperOptions = { dialect: 'sqlite', schema: 'db/schema.sql', lock: 'sql.lock', sqliteStrict: true, types: DEFAULT_TYPES, columnCase: 'preserve' }

// A lock with every form of the format: a statement of one form with no flags, a statement with flag forms, a column with
// no origin, a statement with typed params.
function column(name: string, origin: LockOrigin | undefined, type: string | undefined): LockColumn {
  return { name, origin, type }
}

const LOCK: Lock = {
  schemaHash: 'abc',
  sqliteVersion: '3.53.4',
  tables: [{ name: 'users', columns: [{ name: 'id', type: 'INTEGER', notNull: true, hasDefault: true, origin: undefined }, { name: 'name', type: 'TEXT', notNull: false, hasDefault: false, origin: undefined }] }],
  statements: new Map<string, LockStatement>([
    ['src/a.sql', { hash: 'h1', lock: { forms: [{ flags: [], columns: [column('id', { table: 'users', column: 'id' }, 'INTEGER'), column('n', undefined, undefined)] }], params: [] } }],
    ['src/b.sql#x', { hash: 'h2', lock: { forms: [{ flags: [false], columns: [] }, { flags: [true], columns: [column('id', undefined, 'int8')] }], params: [{ name: 'p', type: 'int4' }] } }],
  ]),
  types: new Map<string, LockType>([['mood', { kind: 'enum', labels: ['sad', "it's ok"] }], ['_mood', { kind: 'array', element: 'mood' }]]),
}

function comparable(lock: Lock): unknown {
  return { schemaHash: lock.schemaHash, sqliteVersion: lock.sqliteVersion, tables: lock.tables, statements: [...lock.statements], types: [...lock.types] }
}

export const rows: readonly Row[] = [
  {
    name: 'a hook that opens each .sql file of a project with one tsconfig reads the lock once: the checked project is kept for each tsconfig',
    check: () => {
      const files = new Map<string, string>([['/p/tsconfig.json', '{ "contentMappers": [{ "package": "@exprtlabs/hyper-sql", "options": { "dialect": "sqlite" } }] }'], ['/p/db/schema.sql', 'CREATE TABLE t (a INTEGER);'], ['/p/src/a.sql', 'SELECT 1'], ['/p/src/b.sql', 'SELECT 2']])
      let lockReads = 0
      const host: Host = { ...memoryHost(files, undefined), readText: (path) => { if (path === '/p/sql.lock') lockReads++; return files.get(path) } }
      const opened = new Map<string, Opened>()
      const got = ['/p/src/a.sql', '/p/src/b.sql'].map((f) => moduleOfFile(host, opened, f))
      return same('refusals', got, [{ kind: 'refused', lines: [noLockMessage('sql.lock')] }, { kind: 'refused', lines: [noLockMessage('sql.lock')] }]) ?? same('lock reads', lockReads, 1)
    },
  },
  {
    name: 'the options of the pull are the contentMappers entry of the tsconfig for this package, which may hold comments and trailing commas',
    check: () => {
      const tsconfig = '{ // the project\n "compilerOptions": { "strict": true, },\n "include": ["src", "db"], "exclude": ["migrations"],\n "contentMappers": [ { "package": "other" }, { "package": "@exprtlabs/hyper-sql", /* mine */ "options": { "dialect": "sqlite", "sqliteStrict": false, "lock": "a//b.lock", }, }, ],\n}'
      const ok = readProjectOptions(tsconfig, 'tsconfig.json')
      const none = readProjectOptions('{ "contentMappers": [] }', 'tsconfig.json')
      const wrong = readProjectOptions('{ "contentMappers": [{ "package": "@exprtlabs/hyper-sql", "options": { "dialect": "oracle" } }] }', 'tsconfig.json')
      const badDialect = optionProblem('dialect', ['dialect'])
      return same('options', ok.kind === 'ok' ? [ok.options.dialect, ok.options.schema, ok.options.lock, ok.options.sqliteStrict, ok.covers] : ok, ['sqlite', 'db/schema.sql', 'a//b.lock', false, { include: ['src', 'db'], exclude: ['migrations'] }])
        ?? same('none', none, { kind: 'unmapped', lines: ['tsconfig.json has no contentMappers entry for "@exprtlabs/hyper-sql"'] })
        ?? same('wrong', wrong.kind === 'bad' ? wrong.lines : wrong, ['tsconfig.json: dialect: ' + coded(badDialect.code, badDialect.messageText)])
        ?? same('strip', stripJsonc('{"a": "x, ] // y", /* c */ "b": [1, 2, ],}'), '{"a": "x, ] // y",  "b": [1, 2 ]}')
    },
  },
  {
    name: 'the command line is pull [--check] or emit [--extensionless] with -p; any other form is a usage error with exit code 2',
    check: () => {
      const host = memoryHost(new Map([['/p/tsconfig.json', '{ "contentMappers": [{ "package": "@exprtlabs/hyper-sql", "options": { "dialect": "sqlite" } }] }']]), undefined)
      const wrong: string[][] = [[], ['push'], ['pull', '--chek'], ['pull', '--extensionless'], ['emit', '--check'], ['pull', '-p'], ['pull', 'x']]
      const refusal = (argv: string[]): unknown => {
        const p = plan(host, argv, '/p')
        return p.kind === 'refused' ? p.result : 'go'
      }
      const codes = wrong.map((argv) => {
        const p = plan(host, argv, '/p')
        return p.kind === 'refused' ? p.result.code : 0
      })
      const emitPlan = (argv: string[]): unknown => {
        const p = plan(host, argv, '/p')
        return p.kind === 'go' ? p.command : p.result
      }
      return same('codes', codes, [2, 2, 2, 2, 2, 2, 2])
        ?? same('emit default', emitPlan(['emit']), { kind: 'emit', tsconfig: 'tsconfig.json', extensionless: false })
        ?? same('emit extensionless', emitPlan(['emit', '--extensionless']), { kind: 'emit', tsconfig: 'tsconfig.json', extensionless: true })
        ?? same('no tsconfig', refusal(['pull', '--check', '-p', 'a/tsconfig.json']), { code: 1, out: NONE, err: ['a/tsconfig.json not found: run from the project folder, or pass -p tsconfig.json'] })
    },
  },
  {
    name: 'the lock text that the writer gives is read back by the lock reader as the same lock',
    check: () => {
      const read = readLock(lockText(LOCK))
      return read.kind === 'bad' ? read.why : same('lock', comparable(read.lock), comparable(LOCK))
    },
  },
  {
    name: 'the query files are the .sql files that the tsconfig include covers and its exclude does not, in name order, with * and ** and a folder name read as TypeScript reads them',
    check: () => {
      const host = memoryHost(new Map([
        ['/p/src/b.sql', ''], ['/p/src/a.sql', ''], ['/p/src/deep/c.sql', ''], ['/p/src/deep/c.test.sql', ''], ['/p/db/schema.sql', ''], ['/p/src/a.ts', ''],
        ['/p/migrations/v1.sql', ''], ['/p/node_modules/x/y.sql', ''], ['/p/.worktrees/w/z.sql', ''], ['/q/other.sql', ''],
      ]), undefined)
      const files = (include: readonly string[], exclude: readonly string[]): readonly string[] => sqlFiles(host, '/p', { include, exclude })
      return same('all', files(['**/*'], []), ['db/schema.sql', 'migrations/v1.sql', 'src/a.sql', 'src/b.sql', 'src/deep/c.sql', 'src/deep/c.test.sql'])
        ?? same('exclude', files(['**/*'], ['migrations', '**/*.test.sql']), ['db/schema.sql', 'src/a.sql', 'src/b.sql', 'src/deep/c.sql'])
        ?? same('include', files(['src', './db/*.sql'], []), ['db/schema.sql', 'src/a.sql', 'src/b.sql', 'src/deep/c.sql', 'src/deep/c.test.sql'])
        ?? same('include *', files(['src/?.sql', 'migrations/v*'], []), ['migrations/v1.sql', 'src/a.sql', 'src/b.sql'])
    },
  },
]

// The lines that the pull gives for the tables of `schema`.
function strictLines(open: () => SqliteDatabase, schema: string, sqliteStrict: boolean): readonly string[] {
  const db = open()
  db.exec(schema)
  const { lines } = readTables(db, { sqliteStrict })
  db.close()
  return lines
}

// The sample of the spec: a CTE and a LEFT JOIN over two STRICT tables.
const SAMPLE_SCHEMA = `CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL) STRICT;
CREATE TABLE posts (id INTEGER PRIMARY KEY, author_id INTEGER NOT NULL REFERENCES users(id), created_at TEXT NOT NULL) STRICT;`

const TOP_AUTHORS = `-- @param since: string
-- @col posts: number
WITH recent AS (
  SELECT author_id, count(*) AS posts, max(created_at) AS last_post FROM posts WHERE created_at >= :since GROUP BY author_id
)
SELECT u.id, u.name, coalesce(r.posts, 0) AS posts, r.last_post, r.author_id
FROM users u LEFT JOIN recent r ON r.author_id = u.id
LIMIT :limit`

// The first statement of `sql` prepared on a database that holds SAMPLE_SCHEMA.
function preparedOn(open: () => SqliteDatabase, sql: string): Prepared {
  const db = open()
  db.exec(SAMPLE_SCHEMA)
  const lexed = lex(sql, 'sqlite')
  const [st] = lexed.kind === 'ok' ? readQueryFile(lexed.tokens).statements : []
  const out: Prepared = st === undefined ? { kind: 'bad', findings: [{ at: { start: 0, length: 0 }, message: 'no statement' }] } : prepareStatement(db, st)
  db.close()
  return out
}

function columnWord(c: LockColumn): string {
  return c.name + ' ' + (c.origin === undefined ? '-' : c.origin.table + '.' + c.origin.column) + ' ' + (c.type ?? '-')
}

// A project folder at /p: the sample schema and the query files.
const TOP_AUTHORS_FILES = new Map([
  ['/p/db/schema.sql', SAMPLE_SCHEMA],
  ['/p/src/top-authors.sql', TOP_AUTHORS],
  ['/p/src/tasks.sql', '-- @name list\nSELECT id FROM users WHERE 1 = 1 /*if :name*/ AND name = :name /*end*/\n-- @name byId\n-- @one\nSELECT id, name FROM users WHERE id = :id'],
])

function project(files: ReadonlyMap<string, string>): Map<string, string> {
  return new Map(files)
}

// The columns of each table of `schema`, as `table.column type notNull hasDefault` words.
function columnsOf(open: () => SqliteDatabase, schema: string): readonly string[] {
  const db = open()
  db.exec(schema)
  const { tables } = readTables(db, { sqliteStrict: false })
  db.close()
  const word = (t: string, c: LockTableColumn): string => t + '.' + c.name + ' ' + c.type + ' ' + (c.notNull ? 'notNull' : 'null') + ' ' + (c.hasDefault ? 'default' : 'noDefault')
  return tables.flatMap((t) => t.columns.map((c) => word(t.name, c)))
}

export const sqliteRows: readonly SqliteRow[] = [
  {
    name: 'a column is NOT NULL when it is declared so, and has a default when it declares one or is generated, virtual or stored',
    check: (open) => same('columns', columnsOf(open, "CREATE TABLE t (a INTEGER NOT NULL, b TEXT, c TEXT NOT NULL DEFAULT 'x', d INTEGER GENERATED ALWAYS AS (a * 2), e INTEGER AS (a + 1) STORED)"), ['t.a INTEGER notNull noDefault', 't.b TEXT null noDefault', 't.c TEXT notNull default', 't.d INTEGER null default', 't.e INTEGER null default']),
  },
  {
    name: 'the primary key of a STRICT table is NOT NULL',
    check: (open) => same('columns', columnsOf(open, 'CREATE TABLE t (id TEXT PRIMARY KEY, n INTEGER) STRICT'), ['t.id TEXT notNull noDefault', 't.n INTEGER null noDefault']),
  },
  {
    name: 'the primary key of a WITHOUT ROWID table is NOT NULL',
    check: (open) => same('columns', columnsOf(open, 'CREATE TABLE t (id TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID'), ['t.id TEXT notNull noDefault', 't.v TEXT null noDefault']),
  },
  {
    name: 'an INTEGER PRIMARY KEY is NOT NULL and has a default, since it is the rowid',
    check: (open) => same('columns', columnsOf(open, 'CREATE TABLE t (id INTEGER PRIMARY KEY, v TEXT)'), ['t.id INTEGER notNull default', 't.v TEXT null noDefault']),
  },
  {
    name: 'any other primary key column of a table that is not STRICT stays nullable',
    check: (open) => same('columns', columnsOf(open, 'CREATE TABLE t (id TEXT PRIMARY KEY); CREATE TABLE u (a INTEGER, b INTEGER, PRIMARY KEY (a, b))'), ['t.id TEXT null noDefault', 'u.a INTEGER null noDefault', 'u.b INTEGER null noDefault']),
  },
  {
    name: 'strict mode gives one line for each table that is not STRICT',
    check: (open) => same('lines', strictLines(open, 'CREATE TABLE tasks (id TEXT); CREATE TABLE notes (id TEXT) STRICT; CREATE TABLE a (x INT)', true), [
      notStrictMessage('a'),
      notStrictMessage('tasks'),
    ]),
  },
  {
    name: 'a view is a table of the lock: every column nullable with no default, the declared type of a bare table column (and its origin, through a rename and another view) and no type for an expression',
    check: (open) => {
      const db = open()
      db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT NOT NULL) STRICT; CREATE VIEW v AS SELECT id, name AS n, upper(name) AS up FROM t; CREATE VIEW w AS SELECT n AS m FROM v')
      const { tables } = readTables(db, { sqliteStrict: true })
      db.close()
      const words = tables.filter((t) => t.name !== 't').flatMap((t) => t.columns.map((c) => t.name + '.' + c.name + ' [' + c.type + '] ' + (c.notNull ? 'notNull' : 'null') + ' ' + (c.hasDefault ? 'default' : 'noDefault') + ' ' + (c.origin === undefined ? '-' : c.origin.table + '.' + c.origin.column)))
      return same('columns', words, ['v.id [INTEGER] null noDefault t.id', 'v.n [TEXT] null noDefault t.name', 'v.up [] null noDefault -', 'w.m [TEXT] null noDefault t.name'])
    },
  },
  {
    name: 'views and FTS5 virtual tables pass strict mode',
    check: (open) => same('lines', strictLines(open, 'CREATE TABLE t (id TEXT) STRICT; CREATE VIEW v AS SELECT id FROM t; CREATE VIRTUAL TABLE f USING fts5(body)', true), NONE),
  },
  {
    name: 'with sqliteStrict false a table that is not STRICT is accepted',
    check: (open) => same('lines', strictLines(open, 'CREATE TABLE tasks (id TEXT)', false), NONE),
  },
  {
    name: 'a statement that prepares gives each column with its origin and type, and null where SQLite gives none',
    check: (open) => {
      const p = preparedOn(open, TOP_AUTHORS)
      return p.kind === 'bad'
        ? p.findings[0]?.message
        : same('columns', p.forms.map((f) => f.flags.length + ' ' + f.columns.map(columnWord).join(', ')), ['0 id users.id INTEGER, name users.name TEXT, posts - -, last_post - -, author_id posts.author_id INTEGER'])
    },
  },
  {
    name: 'a statement that does not prepare gives the database message at its first SQL word, as a Problem line',
    check: (open) => {
      const sql = '-- @one\nSELECT x FROM nope'
      const p = preparedOn(open, sql)
      return p.kind === 'ok' ? 'prepared' : same('lines', p.findings.map((f) => problemLine('src/q.sql', sql, f)), ['src/q.sql:2:1: ' + queryErrorMessage('no such table: nope')])
    },
  },
  {
    name: 'the lock holds one form for each flag combination, with the flags in the order of their first marks',
    check: (open) => {
      const p = preparedOn(open, 'SELECT u.id /*on :a*/, u.name /*end*/ /*on :b*/, u.id AS other /*end*/ FROM users u')
      return p.kind === 'bad' ? p.findings[0]?.message : same('forms', p.forms.map((f) => f.flags.map((v) => (v ? 'T' : 'F')).join('') + ' ' + f.columns.map((c) => c.name).join(',')), ['FF id', 'FT id,other', 'TF id,name', 'TT id,name,other'])
    },
  },
  {
    name: 'every value part on, every value part off and every sort choice is prepared, and a failure in any one fails the statement',
    check: (open) => {
      const messages = [
        'SELECT id FROM users WHERE 1 = 1 /*if :n*/ AND nope = :n /*end*/', // the part on
        'SELECT id FROM users WHERE /*if :n*/ id = :n /*end*/', // the part off
        'SELECT id FROM users ORDER BY /*sort :o a = id | b = nope*/ id /*end*/', // the second choice
      ].map((sql) => {
        const p = preparedOn(open, sql)
        return p.kind === 'ok' ? 'prepared' : p.findings.map((f) => f.message).join(';')
      })
      return same('messages', messages, [queryErrorMessage('no such column: nope'), queryErrorMessage('incomplete input'), queryErrorMessage('no such column: nope')])
    },
  },
  {
    name: 'a statement with more than 3 flags is refused',
    check: (open) => {
      const p = preparedOn(open, 'SELECT id /*on :a*/, 1 /*end*/ /*on :b*/, 2 /*end*/ /*on :c*/, 3 /*end*/ /*on :d*/, 4 /*end*/ FROM users')
      return p.kind === 'ok' ? 'prepared' : same('findings', p.findings.map((f) => f.message), [partMessage({ kind: 'tooManyFlags', name: 'd', max: 3 })])
    },
  },
  {
    name: 'pull writes sql.lock with the schema hash, the tables and every statement of every query file, and the lock reader reads it',
    check: (open) => {
      const files = project(TOP_AUTHORS_FILES)
      const result = pullSqlite(memoryHost(files, open), OPTIONS, COVERS_ALL, '/p')
      const read = readLock(files.get('/p/sql.lock') ?? '')
      return same('result', result, { kind: 'written', lock: 'sql.lock', tables: 2, statements: 3 }) ?? (read.kind === 'bad' ? read.why : same('lock', [read.lock.tables.map((t) => t.name), [...read.lock.statements.keys()], /^3\.\d+\.\d+/.test(read.lock.sqliteVersion ?? '')], [['posts', 'users'], ['src/tasks.sql#list', 'src/tasks.sql#byId', 'src/top-authors.sql'], true]))
    },
  },
  {
    name: 'a pull that is refused writes no lock and gives every line',
    check: (open) => {
      const files = project(new Map([['/p/db/schema.sql', 'CREATE TABLE a (id TEXT)'], ['/p/src/q.sql', 'SELECT x FROM nope']]))
      const result = pullSqlite(memoryHost(files, open), OPTIONS, COVERS_ALL, '/p')
      return same('result', result, { kind: 'refused', lines: [notStrictMessage('a'), 'src/q.sql:1:1: ' + queryErrorMessage('no such table: nope')] }) ?? same('lock', files.has('/p/sql.lock'), false)
    },
  },
  {
    name: 'pull --check is fresh after a pull, and stale for a changed statement, a new statement or a changed schema, but not for an annotation or a comment',
    check: (open) => {
      const files = project(TOP_AUTHORS_FILES)
      const host = memoryHost(files, open)
      pullSqlite(host, OPTIONS, COVERS_ALL, '/p')
      const stale = (): readonly string[] => {
        const c = checkLock(host, OPTIONS, COVERS_ALL, '/p')
        return c.kind === 'fresh' ? [] : c.lines
      }
      const lines: (readonly string[])[] = [stale()]
      const top = files.get('/p/src/top-authors.sql') ?? ''
      files.set('/p/src/top-authors.sql', '-- @col posts: bigint\n/* a comment */ ' + top.replace('LIMIT', '  LIMIT'))
      lines.push(stale())
      files.set('/p/src/top-authors.sql', top.replace('LIMIT :limit', 'LIMIT :limit + 1'))
      lines.push(stale())
      files.set('/p/src/top-authors.sql', top)
      files.set('/p/src/new.sql', 'SELECT 1')
      lines.push(stale())
      files.delete('/p/src/new.sql')
      files.set('/p/db/schema.sql', SAMPLE_SCHEMA + '\nCREATE TABLE t (a TEXT) STRICT;')
      lines.push(stale())
      const message = ': ' + STALE_MESSAGE
      return same('stale lines', lines, [NONE, NONE, ['src/top-authors.sql:1:1' + message], ['src/new.sql:1:1' + message], ['db/schema.sql:1:1' + message]])
    },
  },
  {
    name: 'emit writes *.sql.gen.ts with ./schema.sql.gen.ts by default, and ./schema.sql.gen with extensionless while still writing and cleaning *.sql.gen.ts',
    check: (open) => {
      const options: MapperOptions = { ...OPTIONS, schema: 'src/schema.sql' }
      const files = project(new Map([
        ['/p/src/schema.sql', SAMPLE_SCHEMA],
        ['/p/src/by-id.sql', '-- @one\nSELECT id, name FROM users WHERE id = :id'],
        ['/p/src/gone.sql.gen.ts', genHeader('gone.sql') + 'export {}\n'],
      ]))
      const host = memoryHost(files, open)
      pullSqlite(host, options, COVERS_ALL, '/p')
      const def = emit(host, options, COVERS_ALL, '/p')
      if (def.kind !== 'written') return 'default emit refused: ' + def.lines.join('; ')
      const defQuery = files.get('/p/src/by-id.sql.gen.ts') ?? ''
      const defCheck = same('default result', [def.files, def.removed, files.has('/p/src/schema.sql.gen.ts'), files.has('/p/src/gone.sql.gen.ts')], [2, 1, true, false])
        ?? same('default import', defQuery.includes("from './schema.sql.gen.ts'"), true)
      if (defCheck !== undefined) return defCheck
      files.set('/p/src/gone2.sql.gen.ts', genHeader('gone2.sql') + 'export {}\n')
      const ext = emit(host, options, COVERS_ALL, '/p', GEN_IMPORT_EXTENSIONLESS)
      if (ext.kind !== 'written') return 'extensionless emit refused: ' + ext.lines.join('; ')
      const extQuery = files.get('/p/src/by-id.sql.gen.ts') ?? ''
      let repeatWrites = 0
      const countingHost = { ...host, writeText: (path: string, text: string) => { repeatWrites++; host.writeText(path, text) } }
      const repeat = emit(countingHost, options, COVERS_ALL, '/p', GEN_IMPORT_EXTENSIONLESS)
      if (repeat.kind !== 'written') return 'repeat emit refused: ' + repeat.lines.join('; ')
      return same('extensionless result', [ext.files, ext.removed, files.has('/p/src/schema.sql.gen.ts'), files.has('/p/src/schema.sql.gen'), files.has('/p/src/gone2.sql.gen.ts'), repeatWrites], [2, 1, true, false, false, 0])
        ?? same('extensionless import', [extQuery.includes("from './schema.sql.gen'"), extQuery.includes("from './schema.sql.gen.ts'")], [true, false])
    },
  },
]

export interface Report {
  readonly total: number
  readonly failures: readonly string[]
}

// Runs every row; the rows that need SQLite run only when the host has one (`open` is undefined when it has none).
export function runPullRows(open: (() => SqliteDatabase) | undefined): Report {
  const failures: string[] = []
  let total = 0
  const note = (name: string, failure: string | undefined): void => {
    total++
    if (failure !== undefined) failures.push(name + ': ' + failure)
  }
  for (const row of rows) note(row.name, row.check())
  if (open !== undefined) for (const row of sqliteRows) note(row.name, row.check(open))
  return { total, failures }
}
