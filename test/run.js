// Node entry of the test tables: runs the rows of test/mapper.test.ts and test/pull.test.ts (Node strips the types) and the
// command-line check, and sets the exit code. The pull rows that need SQLite run here, on the Node Host. Needs dist/ (`npm run build`).
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { nodeHost } from '../bin/host.js'
import { rows, runRows } from './mapper.test.ts'
import { runPullRows } from './pull.test.ts'
import { STALE_MESSAGE } from '../src/mapper/problems.ts'
import { genHeader } from '../src/pull/virtual.ts'
import { sslRequest } from '../src/pull/pg/frames.ts'
import { openSession } from '../src/pull/pg/session.ts'
import { postgres } from '../src/runtime/postgres.ts'
import { PG_DRIVERS, ROOT, defaultOptions, generatedProject, onCI, onPostgres, pgLink } from './project.js'
import { fileRows as browserFileRows, rows as browserHashRows } from './browser-host.test.ts'
import { hashRows, liveRows, rows as pgRows, scriptedRows } from './pg.test.ts'
import { asyncRows as runtimeAsyncRows, rows as runtimeRows, sqliteRows as runtimeSqliteRows } from './runtime.test.ts'

// What the sample program prints (test/sample/main.ts).
const SAMPLE_OUTPUT = [
  '[1,1,1]',
  '{"id":1,"name":"ann","bio":"hi"}',
  'undefined',
  '[{"id":1,"name":"ann","posts":2,"last_post":"2026-01-03"},{"id":2,"name":"bob","posts":1,"last_post":"2026-01-01"},{"id":3,"name":"cy","posts":0,"last_post":null}]',
  '[{"id":1,"active":true},{"id":2,"active":false}]',
  '[{"id":1,"bio":"hi"}]',
  '[{"id":1,"name":"ann"},{"id":2,"name":"bob"},{"id":3,"name":"cy"}]',
  '[{"id":2,"name":"bob","bio":null}]',
  '[{"id":1,"name":"ann"},{"id":3,"name":"cy"}]',
  '1',
  '1',
  '{"id":2}',
  '{"id":1,"name":"ann"}',
  '1',
  '{"id":1,"body":{"theme":"dark"}}',
  'src/prefs-of.sql: column body: expected JSON text, got text',
  'src/prefs-of.sql: column body: expected JSON that the check function accepts, got text',
  '{"id":1,"status":"open","priority":2}',
  'src/ticket-by-id.sql: column status: expected one of open, closed, got text',
  'src/ticket-by-id.sql: column priority: expected one of 1, 2, 3, got a number',
  'src/user-by-id.sql: column name: expected text, got NULL',
  'src/by-name.sql: a statement annotated @one gave a second row',
  'src/active-users.sql: column active: expected 0 or 1, got a number',
]

// What the Postgres sample program prints (test/sample-pg/main.ts).
const PG_SAMPLE_OUTPUT = [
  'INSERT INTO people (name, age, active, born) VALUES ($1, $2, $3, $4) | ["ann",30,1,"2000-01-02"]',
  '{"changes":1}',
  'SELECT id, name, age, score, active, balance, born, seen, feeling FROM people WHERE id = $1 | ["1n"]',
  '{"id":"1n","name":"ann","age":30,"score":1.5,"active":true,"balance":"12.50","born":"2000-01-02","seen":"2026-01-02 03:04:05+00","feeling":"ok"}',
  'SELECT id, name, age, score, active, balance, born, seen, feeling FROM people WHERE id = $1 | ["9n"]',
  'undefined',
  'SELECT count(*) AS n FROM people | []',
  '[{"n":"3n"}]',
  'SELECT id, name FROM people WHERE true ORDER BY name, id LIMIT $1 | [5]',
  '[{"id":"1n","name":"ann"},{"id":"2n","name":"bob"}]',
  'SELECT id, name , age FROM people WHERE true AND name = $1 AND id = ANY($2) ORDER BY id LIMIT $3 | ["bob","{1,2}",5]',
  '[{"id":"2n","name":"bob","age":null}]',
  'SELECT id, prefs, extra FROM people WHERE id = $1 | ["1n"]',
  '{"id":"1n","prefs":{"theme":"dark"},"extra":{"n":[1,2]}}',
  'UPDATE people SET prefs = $1, extra = $2 WHERE id = $3 | ["{\\"theme\\":\\"dark\\"}","{\\"n\\":[1,2]}","1n"]',
  '{"changes":1}',
  'SELECT id, name, age, score, active, balance, born, seen, feeling FROM people WHERE id = $1 | ["1n"]',
  'src/person-by-id.sql: a statement annotated @one gave a second row',
  'SELECT id, name, age, score, active, balance, born, seen, feeling FROM people WHERE id = $1 | ["1n"]',
  'src/person-by-id.sql: column name: expected text, got NULL',
  'SELECT id, name, age, score, active, balance, born, seen, feeling FROM people WHERE id = $1 | ["1n"]',
  'src/person-by-id.sql: column feeling: expected one of sad, ok, happy, got text',
  'SELECT id, prefs, extra FROM people WHERE id = $1 | ["1n"]',
  'src/prefs-of.sql: column prefs: expected JSON that the check function accepts, got text',
  'INSERT INTO people (name, age, active, born) VALUES ($1, $2, $3, $4) | ["x",null,0,null]',
  'src/add-person.sql: the database gave no count of changes',
]

// bin/hyper-sql.js on a sample folder: pull writes sql.lock, pull --check exits 0 on it and 1 once a statement changes.
function cliFailures() {
  const dir = mkdtempSync(join(tmpdir(), 'hyper-sql-cli-'))
  mkdirSync(join(dir, 'db'))
  mkdirSync(join(dir, 'src'))
  writeFileSync(join(dir, 'tsconfig.json'), '{ "contentMappers": [{ "package": "@exprtlabs/hyper-sql", "extensions": [".sql"], "options": { "dialect": "sqlite" } }] }')
  writeFileSync(join(dir, 'db/schema.sql'), 'CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL) STRICT;')
  writeFileSync(join(dir, 'src/by-id.sql'), 'SELECT id, name FROM users WHERE id = :id')
  const cli = (...args) => spawnSync('node', [new URL('../bin/hyper-sql.js', import.meta.url).pathname, ...args], { cwd: dir, encoding: 'utf8' })
  const failures = []
  const expect = (what, r, status) => { if (r.status !== status) failures.push('hyper-sql ' + what + ': exit ' + r.status + ', want ' + status + ': ' + r.stderr + r.stdout) }
  expect('check with no lock', cli('pull', '--check'), 1)
  expect('pull', cli('pull'), 0)
  if (!/"src\/by-id.sql"/.test(readFileSync(join(dir, 'sql.lock'), 'utf8'))) failures.push('hyper-sql pull: sql.lock has no statement')
  expect('check after pull', cli('pull', '--check'), 0)
  writeFileSync(join(dir, 'src/by-id.sql'), 'SELECT id FROM users WHERE id = :id')
  expect('check after an edit', cli('pull', '--check'), 1)
  rmSync(dir, { recursive: true })
  return failures
}

// scripts/leak-check.js on made-up names: a planted name fails with path:line and the output never holds it; a clean file, a common word and part of an
// identifier pass; the schema file gives table and column names; a name matches in any case and with or without `_`, `-` and spaces; a path, a commit message,
// an author and a tag hold a name too; the home path and the account name fail; --history finds a name that the tree no longer holds.
function leakFailures() {
  const dir = mkdtempSync(join(tmpdir(), 'hyper-sql-leak-'))
  const failures = []
  const script = ROOT + '/scripts/leak-check.js'
  const run = (env, ...args) => spawnSync('node', [script, ...args], { cwd: dir, encoding: 'utf8', env: { PATH: process.env.PATH, ...env } })
  const expect = (what, r, status, lines) => {
    if (/zorb|quuxco/i.test(r.stdout + r.stderr)) failures.push('leak-check ' + what + ': the output holds a name: ' + JSON.stringify(r.stdout + r.stderr))
    if (r.status !== status || r.stdout.split('\n').sort().join('\n') !== lines.map((l) => l + '\n').sort().join('').split('\n').sort().join('\n')) failures.push('leak-check ' + what + ': exit ' + r.status + ', stdout ' + JSON.stringify(r.stdout) + ': ' + r.stderr)
  }
  const hyperts = 'hyper' + 'ts' // built, so no file of the package holds the text
  const names = { HYPER_SQL_PRIVATE_NAMES: 'Zorb-Lax, quuxco', HYPER_SQL_PRIVATE_SCHEMAS: join(dir, 'private.sql'), USER: 'zorbacct' }
  writeFileSync(join(dir, 'private.sql'), 'CREATE TABLE zorb_items (id INTEGER PRIMARY KEY, name TEXT, -- vexil_note\n  frob_col TEXT NOT NULL, CONSTRAINT unique_frob UNIQUE (frob_col, id));')
  writeFileSync(join(dir, 'clean.txt'), 'the id and name of a zorb, a frob and a status\n')
  writeFileSync(join(dir, 'name.txt'), 'one\nthe ZORBLAX table\nZorb Lax\nzorb_lax\n')
  writeFileSync(join(dir, 'schema.txt'), 'SELECT frob_col FROM zorb_items\nconst FrobCol = 1\nfrobcolumn\n')
  writeFileSync(join(dir, 'home.txt'), 'at ' + '/Users' + '/somebody/work\n')
  writeFileSync(join(dir, 'account.txt'), 'by zorbacct\n')
  writeFileSync(join(dir, 'prose.txt'), 'the HyperTS build, not ' + hyperts + ' or @' + hyperts + '/sys\n')
  writeFileSync(join(dir, 'zorblax-notes.txt'), 'nothing here\n')
  expect('clean file', run(names, 'clean.txt'), 0, [])
  expect('a project name in other cases and separators', run(names, 'name.txt'), 1, ['name.txt:2', 'name.txt:3', 'name.txt:4'])
  expect('a schema name, as snake_case, camelCase and inside a longer word', run(names, 'schema.txt'), 1, ['schema.txt:1', 'schema.txt:2'])
  expect('the home path', run(names, 'home.txt'), 1, ['home.txt:1'])
  expect('the account name', run(names, 'account.txt'), 1, ['account.txt:1'])
  expect('the account name on CI', run({ ...names, CI: 'true' }, 'account.txt'), 0, [])
  expect('a path that holds a name, printed with the name masked', run(names, 'zorblax-notes.txt'), 1, ['***-notes.txt:path'])
  expect('a folder, with no names set', run({}, '.'), 1, ['home.txt:1']) // the home path alone: no env, no account
  expect('hyperts as a package, a path or lower case', run({ HYPER_SQL_PRIVATE_NAMES: hyperts }, 'prose.txt'), 1, ['prose.txt:1'])
  expect('HyperTS as a plain word', run({ HYPER_SQL_PRIVATE_NAMES: hyperts }, 'clean.txt'), 0, [])
  expect('a path and --history', run(names, '--history', 'a.txt'), 2, [])
  const git = (author, ...args) => spawnSync('git', ['-c', 'user.name=' + author, '-c', 'user.email=t@example.invalid', ...args], { cwd: dir, encoding: 'utf8' })
  git('t', 'init', '-q')
  git('t', 'add', 'name.txt', 'clean.txt', 'zorblax-notes.txt')
  git('t', 'commit', '-q', '-m', 'one')
  const first = git('t', 'rev-list', '--max-parents=0', 'HEAD').stdout.trim()
  writeFileSync(join(dir, 'name.txt'), 'one\n')
  git('t', 'rm', '-q', 'zorblax-notes.txt')
  git('Quuxco Dev', 'commit', '-q', '-a', '-m', 'two')
  const second = git('t', 'rev-parse', 'HEAD').stdout.trim()
  git('t', 'branch', 'quuxco/wip')
  git('t', 'commit', '-q', '--allow-empty', '-m', 'zorb lax again')
  const third = git('t', 'rev-parse', 'HEAD').stdout.trim()
  git('t', 'tag', '-a', 'v1', '-m', 'quuxco release')
  expect('the tracked files, which no longer hold the name', run(names), 0, [])
  expect('every revision: a line, a path, an author, a message and a tag', run(names, '--history'), 1, [first + ':name.txt:2', first + ':name.txt:3', first + ':name.txt:4', '***-notes.txt:path', second + ':commit', third + ':commit', 'refs/tags/v1:ref', 'refs/heads/***/wip:ref'])
  expect('a name that is hex, found in the hash of a commit but in no text', run({ HYPER_SQL_PRIVATE_NAMES: first.slice(0, 5) }, '--history'), 0, [])
  writeFileSync(join(dir, 'zorblax-gone.txt'), 'zorblax\n')
  git('t', 'add', 'zorblax-gone.txt')
  git('t', 'commit', '-q', '-m', 'four')
  rmSync(join(dir, 'zorblax-gone.txt'))
  expect('a tracked file that is gone from the work tree, read from the index', run(names), 1, ['***-gone.txt:path', '***-gone.txt:1'])
  expect('a path that is not there', run(names, 'zorblax-missing.txt'), 2, [])
  rmSync(dir, { recursive: true })
  return failures
}

// A sample project (test/<name>, made of schema.sql, queries and main.ts): the generated modules are written next to its files and checked with tsc,
// and its Node entry (`entry`, the source of node-entry.ts) runs them; the output must be `want`. SQLite pulls its lock first; a Postgres project has its lock committed.
// SAMPLE_OUT names a folder to keep the SQLite project in, and SAMPLE_OUT-pg the Postgres one: the stage gate builds them natively too.
function generatedFailures(name, dialect, entry, want) {
  const kept = process.env.SAMPLE_OUT === undefined ? undefined : process.env.SAMPLE_OUT + (dialect === 'sqlite' ? '' : '-pg')
  const dir = kept ?? mkdtempSync(join(tmpdir(), 'hyper-sql-' + name + '-'))
  if (kept !== undefined) { rmSync(dir, { recursive: true, force: true }); mkdirSync(dir, { recursive: true }) }
  cpSync(ROOT + '/test/' + name, dir, { recursive: true })
  const failures = []
  const built = generatedProject(dir, 'main.ts', defaultOptions(dialect, 'db/schema.sql'))
  if (built.failure !== undefined) return [name + ' ' + built.failure]
  if (built.tsc.status !== 0) failures.push(name + ' tsc: ' + built.tsc.stdout + built.tsc.stderr)
  writeFileSync(join(dir, 'node-entry.ts'), entry)
  const ran = spawnSync('node', ['node-entry.ts'], { cwd: dir, encoding: 'utf8' })
  if (ran.status !== 0) failures.push(name + ' run: ' + ran.stderr)
  else if (ran.stdout !== want.join('\n') + '\n') failures.push(name + ' output:\n' + ran.stdout)
  if (kept === undefined) rmSync(dir, { recursive: true })
  return failures
}

const SQLITE_ENTRY = "import { readFileSync } from 'node:fs'\nimport { DatabaseSync } from 'node:sqlite'\nimport { program } from './main.ts'\nfor (const line of program(() => new DatabaseSync(':memory:'), readFileSync(new URL('./db/schema.sql', import.meta.url), 'utf8'))) console.log(line)\n"
const POSTGRES_ENTRY = "import { program } from './main.ts'\nfor (const line of await program()) console.log(line)\n"

// The two doors that run without TypeScript's mapper, on one query: `node --import bin/register.js` runs a program that imports `.sql`
// itself, and `hyper-sql emit` writes `.sql.gen.ts` files that plain tsc (strict) checks and Node runs. Both print the same row.
function doorFailures() {
  const dir = mkdtempSync(join(tmpdir(), 'hyper-sql-doors-'))
  mkdirSync(join(dir, 'db'))
  mkdirSync(join(dir, 'src'))
  mkdirSync(join(dir, 'node_modules/@exprtlabs'), { recursive: true })
  symlinkSync(ROOT, dir + '/node_modules/@exprtlabs/hyper-sql')
  writeFileSync(join(dir, 'tsconfig.json'), '{ "contentMappers": [{ "package": "@exprtlabs/hyper-sql", "extensions": [".sql"], "options": { "dialect": "sqlite" } }] }')
  writeFileSync(join(dir, 'db/schema.sql'), 'CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL) STRICT;')
  writeFileSync(join(dir, 'src/by-id.sql'), 'SELECT id, name FROM users WHERE id = :id')
  const program = (spec) => "import { sqlite } from '@exprtlabs/hyper-sql'\nimport type { SqliteHandle } from '@exprtlabs/hyper-sql'\nimport { byId } from '" + spec + "'\nexport function program(db: SqliteHandle & { exec(sql: string): void }): string {\n  db.exec(\"CREATE TABLE users (id INTEGER PRIMARY KEY, name TEXT NOT NULL) STRICT; INSERT INTO users VALUES (1, 'ann')\")\n  return JSON.stringify(byId(sqlite(db), { id: 1 }))\n}\n"
  writeFileSync(join(dir, 'hook.ts'), program('./src/by-id.sql'))
  writeFileSync(join(dir, 'gen.ts'), program('./src/by-id.sql.gen.ts'))
  writeFileSync(join(dir, 'entry.ts'), "import { DatabaseSync } from 'node:sqlite'\nconst { program } = await import(process.argv[2] ?? '')\nconsole.log(program(new DatabaseSync(':memory:')))\n")
  const node = (...args) => spawnSync('node', args, { cwd: dir, encoding: 'utf8' })
  const failures = []
  const want = '[{"id":1,"name":"ann"}]\n'
  const expect = (what, r) => { if (r.status !== 0 || r.stdout !== want) failures.push('doors ' + what + ': exit ' + r.status + ': ' + r.stderr + r.stdout) }
  const pulled = node(ROOT + '/bin/hyper-sql.js', 'pull')
  if (pulled.status !== 0) return ['doors pull: ' + pulled.stderr + pulled.stdout]
  expect('hook', node('--import', ROOT + '/bin/register.js', 'entry.ts', './hook.ts'))
  writeFileSync(join(dir, 'src/gone.sql.gen.ts'), genHeader('gone.sql') + 'export {}\n') // emit wrote it for a .sql file that is gone: emit removes it
  writeFileSync(join(dir, 'src/mine.sql.gen.ts'), 'export {}\n') // no mark of emit: not its file, whatever its name
  const emitted = node(ROOT + '/bin/hyper-sql.js', 'emit')
  if (emitted.status !== 0) failures.push('doors emit: ' + emitted.stderr + emitted.stdout)
  if (existsSync(join(dir, 'src/gone.sql.gen.ts')) || !existsSync(join(dir, 'src/mine.sql.gen.ts'))) failures.push('doors emit: the generated module of a gone .sql file stays, or a file that emit did not write is removed')
  writeFileSync(join(dir, 'tsconfig.check.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', lib: ['ES2022', 'ESNext.Disposable', 'DOM'], module: 'ESNext', moduleResolution: 'Bundler', strict: true, noUncheckedIndexedAccess: true, noUnusedLocals: true, noEmit: true, allowImportingTsExtensions: true, types: [] }, files: ['gen.ts'] }))
  const checked = spawnSync(process.env.TSC ?? 'tsc', ['-p', 'tsconfig.check.json'], { cwd: dir, encoding: 'utf8' })
  if (checked.status !== 0) failures.push('doors tsc: ' + checked.stdout + checked.stderr)
  expect('emit', node('entry.ts', './gen.ts'))
  // A stale lock (a statement edited after the pull): the hook and emit refuse with the line of `pull --check`, and emit writes no module.
  writeFileSync(join(dir, 'src/by-id.sql'), 'SELECT id FROM users WHERE id = :id')
  rmSync(join(dir, 'src/by-id.sql.gen.ts'))
  const stale = 'src/by-id.sql:1:1: ' + STALE_MESSAGE
  const refuses = (what, r) => { if (r.status === 0 || !r.stderr.includes(what)) failures.push('doors: want a refusal with ' + JSON.stringify(what) + ', got exit ' + r.status + ': ' + r.stderr + r.stdout) }
  refuses(stale, node('--import', ROOT + '/bin/register.js', 'entry.ts', './hook.ts'))
  refuses(stale, node(ROOT + '/bin/hyper-sql.js', 'emit'))
  if (existsSync(join(dir, 'src/by-id.sql.gen.ts'))) failures.push('doors emit: a module is written from a stale lock')
  // The nearest tsconfig with a contentMappers entry holds the options error; one with no entry is skipped.
  mkdirSync(join(dir, 'sub/plain'), { recursive: true })
  writeFileSync(join(dir, 'sub/tsconfig.json'), '{ "contentMappers": [{ "package": "@exprtlabs/hyper-sql", "options": { "dialect": "oracle" } }] }')
  writeFileSync(join(dir, 'sub/plain/tsconfig.json'), '{ "compilerOptions": {} }')
  writeFileSync(join(dir, 'sub/plain/q.sql'), 'SELECT 1')
  refuses('sub/tsconfig.json: dialect: ', node('--import', ROOT + '/bin/register.js', 'entry.ts', './sub/plain/q.sql'))
  rmSync(dir, { recursive: true })
  return failures
}

// The annotations that tsc judges (check.ts, Proves and Takes), each statement in a file of its own: a brand over the base, and an annotation that only narrows NULL, are no Problem
// (read and bind); an alias of boolean, a label union or a string on a bound INTEGER, a template literal or `any` over TEXT, and a narrower type than a check function proves (a label union, an object) are one Problem each; an exact JSON annotation is none.
function provenFailures() {
  const dir = mkdtempSync(join(tmpdir(), 'hyper-sql-proven-'))
  mkdirSync(dir + '/db')
  mkdirSync(dir + '/src')
  writeFileSync(join(dir, 'db/schema.sql'), "CREATE TABLE users (id INTEGER PRIMARY KEY, active INTEGER NOT NULL, email TEXT NOT NULL, bio TEXT) STRICT;\nCREATE TABLE prefs (id INTEGER PRIMARY KEY, mode TEXT NOT NULL, -- @type Mode check isMode from '../src/types.ts'\n  conf TEXT NOT NULL -- @type Conf check isConf from '../src/types.ts'\n) STRICT;")
  writeFileSync(join(dir, 'src/types.ts'), "export type Flag = boolean\nexport type UserId = number & { readonly brand: 'UserId' }\nexport type Mail = `${string}@${string}`\nexport type Mode = string\nexport function isMode(v: unknown): v is Mode { return typeof v === 'string' }\nexport interface Conf { readonly kind: string }\nexport function isConf(v: unknown): v is Conf { return typeof v === 'object' && v !== null }\nexport type Narrow = { readonly kind: 'a' }\n")
  const statements = {
    brand: "-- @import { UserId } from './types.ts'\n-- @param id: UserId\n-- @col id: UserId\nSELECT id FROM users WHERE id = :id",
    narrowed: '-- @col bio: string\nSELECT bio FROM users WHERE bio IS NOT NULL',
    flag: "-- @import { Flag } from './types.ts'\n-- @param active: Flag\nSELECT id FROM users WHERE active = :active",
    template: "-- @import { Mail } from './types.ts'\n-- @col email: Mail\nSELECT email FROM users",
    narrowerJson: "-- @col mode: 'dark' | 'light'\nSELECT mode FROM prefs",
    narrowerObject: "-- @import { Narrow } from './types.ts'\n-- @col conf: Narrow\nSELECT conf FROM prefs",
    exactObject: "-- @import { Conf } from './types.ts'\n-- @col conf: Conf\nSELECT conf FROM prefs",
    labelBind: "-- @param n: 'a' | 'b'\nSELECT id FROM users WHERE id = :n",
    stringBind: '-- @param n: string\nSELECT id FROM users WHERE id = :n',
    anyAnnotation: '-- @col email: any\nSELECT email FROM users',
  }
  for (const [name, sql] of Object.entries(statements)) writeFileSync(join(dir, 'src/' + name + '.sql'), sql)
  writeFileSync(join(dir, 'main.ts'), Object.keys(statements).map((n) => "import './src/" + n + ".sql.ts'\n").join(''))
  const built = generatedProject(dir, 'main.ts', defaultOptions('sqlite', 'db/schema.sql'))
  rmSync(dir, { recursive: true })
  if (built.failure !== undefined) return ['proven ' + built.failure]
  const errors = (built.tsc.stdout + built.tsc.stderr).split('\n').filter((l) => l.includes('error TS'))
  const proven = errors.filter((l) => l.includes("the annotation's type is not proven")).map((l) => l.slice(0, l.indexOf('.sql.ts')).replace('src/', '')).sort()
  return JSON.stringify(proven) === JSON.stringify(['anyAnnotation', 'flag', 'labelBind', 'narrowerJson', 'narrowerObject', 'stringBind', 'template']) ? [] : ['proven: want one Problem each for anyAnnotation, flag, labelBind, narrowerJson, narrowerObject, stringBind and template, got ' + proven.join(', '), ...errors]
}

// What a row says: its failure text, or undefined. A row that throws or rejects fails alone; it does not end the run and lose the other rows.
async function settle(check) {
  try {
    return await check()
  } catch (e) {
    return 'threw ' + (e instanceof Error ? e.message : String(e))
  }
}

// The rows of one table, each judged alone: [name, failure or undefined] for each.
function judge(table, check) {
  return Promise.all(table.map(async (row) => [row.name, await settle(() => check(row))]))
}

function failureLines(judged) {
  return judged.flatMap(([name, f]) => (f === undefined ? [] : [name + ': ' + f]))
}

// The rows of test/runtime.test.ts, each judged alone.
async function runtimeReport() {
  const open = () => nodeHost.openSqlite(':memory:')
  const judged = [...await judge(runtimeRows, (row) => row.check()), ...await judge(runtimeSqliteRows, (row) => row.check(open)), ...await judge(runtimeAsyncRows, (row) => row.check())]
  return { total: judged.length, failures: failureLines(judged) }
}

// nodeHost.connect against a loopback echo server: what is written comes back, and read gives undefined once the connection has closed.
async function echoFailures() {
  const server = createServer((c) => { c.pipe(c) })
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  try {
    const socket = await nodeHost.connect('127.0.0.1', server.address().port)
    socket.write(new TextEncoder().encode('hello'))
    let got = ''
    while (got.length < 5) {
      const chunk = await socket.read()
      if (chunk === undefined) break
      got += new TextDecoder().decode(chunk)
    }
    socket.close()
    const end = await socket.read()
    return got === 'hello' && end === undefined ? [] : ['echo: got ' + JSON.stringify(got) + ', then ' + String(end)]
  } finally {
    server.close()
  }
}

// A server that answers SSLRequest with 'S' and then an AuthenticationOk in plain (CVE-2021-23222): in the same chunk as the 'S' the session
// refuses the answer, and in a chunk of its own that waits in the queue, startTls refuses the handshake. Neither passes for TLS data.
async function tlsInjectionFailures() {
  const injected = Buffer.from('520000000800000000', 'hex')
  let together = true
  const server = createServer((c) => {
    c.setNoDelay(true)
    c.on('error', () => {})
    c.once('data', () => {
      if (together) c.write(Buffer.concat([Buffer.from('S'), injected]))
      else { c.write('S'); setTimeout(() => c.write(injected), 20) }
    })
  })
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  const port = server.address().port
  try {
    const failures = []
    const opened = await openSession(nodeHost, { host: '127.0.0.1', port, user: 'u', password: 'p', database: 'd', sslMode: 'require' })
    if (opened.kind !== 'refused' || !opened.message.includes('did not agree to TLS')) failures.push('tls with the injection in the answer: ' + JSON.stringify(opened))
    together = false
    const socket = await nodeHost.connect('127.0.0.1', port)
    socket.write(sslRequest())
    const answer = await socket.read()
    await new Promise((resolve) => { setTimeout(resolve, 100) }) // the injected bytes are queued by now
    const outcome = await Promise.race([socket.startTls('127.0.0.1', false).then(() => 'started', (e) => e.message), new Promise((resolve) => { setTimeout(() => { resolve('waits for a handshake') }, 1000) })])
    socket.close()
    if (answer?.length !== 1 || outcome !== 'plain bytes arrived before the TLS handshake') failures.push('tls with the injection after the answer: answer ' + String(answer?.length) + ' bytes, startTls ' + outcome)
    return failures
  } finally {
    server.close()
  }
}

// The rows of test/pg.test.ts, each judged alone.
async function pgReport() {
  const judged = [...await judge(pgRows, (row) => row.check()), ...await judge(hashRows, (row) => row.check(nodeHost)), ...await judge(scriptedRows, (row) => row.check())]
  return { total: judged.length, failures: failureLines(judged) }
}

// The rows of test/browser-host.test.ts: the browser Host's SHA-256 against the Node host's, and its file operations.
async function browserHostReport() {
  const judged = [...await judge(browserHashRows, (row) => row.check(nodeHost)), ...await judge(browserFileRows, (row) => row.check())]
  return { total: judged.length, failures: failureLines(judged) }
}

// What liveProgram (test/sample-pg/main.ts) prints on a server: the generated functions, over postgres(client) and a client made of the package's own session.
const PG_LIVE_OUTPUT = [
  '{"changes":1}',
  '{"changes":1}',
  '{"id":"1n","name":"ann","age":30,"score":null,"active":true,"balance":"0","born":"2000-01-02","seen":"string","feeling":"ok"}',
  'undefined',
  '[{"n":"2n"}]',
  '[{"id":"1n","name":"ann"},{"id":"2n","name":"bob"}]',
  '[{"id":"1n","name":"ann"}]',
  '[{"id":"2n","name":"bob","age":null}]',
  '{"changes":1}',
  '{"id":"1n","prefs":{"theme":"dark"},"extra":{"n":[1,2]}}',
  '{"id":"2n","prefs":null,"extra":null}',
]

// The generated modules of the Postgres sample on a real server (PGURL), once over each client (the package's own wire client and pg 8): schema.sql in a schema of its own,
// dropped after, then liveProgram, which must print PG_LIVE_OUTPUT on both.
async function liveSampleFailures(url) {
  const dir = mkdtempSync(join(tmpdir(), 'hyper-sql-live-'))
  try {
    cpSync(ROOT + '/test/sample-pg', dir, { recursive: true })
    const built = generatedProject(dir, 'main.ts', defaultOptions('postgres', 'db/schema.sql'))
    if (built.failure !== undefined) return ['live sample ' + built.failure]
    if (built.tsc.status !== 0) return ['live sample tsc: ' + built.tsc.stdout + built.tsc.stderr]
    const { liveProgram } = await import(pathToFileURL(join(dir, 'main.ts')).href)
    const failures = []
    for (const driver of PG_DRIVERS) {
      const ran = await onPostgres(url, readFileSync(join(dir, 'db/schema.sql'), 'utf8'), driver, (client) => liveProgram(postgres(client))).catch((e) => ({ failure: 'threw ' + e.message }))
      if (ran.failure !== undefined) failures.push('live sample (' + driver + ' client): ' + ran.failure)
      else if (JSON.stringify(ran.value) !== JSON.stringify(PG_LIVE_OUTPUT)) failures.push('live sample (' + driver + ' client) output:\n' + ran.value.join('\n'))
    }
    return failures
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

// The rows that need a Postgres server (PGURL, the URL of a role with a password); without it they are skipped and say so.
async function liveReport() {
  const url = process.env.PGURL
  if (url === undefined && onCI()) return { total: 1, failures: ['live rows: PGURL is not set on CI'] }
  if (url === undefined) {
    console.log('pg live rows skipped: PGURL is not set')
    return { total: 0, failures: [] }
  }
  const failures = []
  for (const row of liveRows) {
    const f = await settle(() => row.check({ host: nodeHost, url, root: ROOT, openPg: pgLink }))
    if (f !== undefined) failures.push(row.name + ': ' + f)
  }
  failures.push(...await liveSampleFailures(url))
  return { total: liveRows.length + PG_DRIVERS.length, failures } // the live sample run is one row for each client
}

const reports = [runRows(rows), runPullRows(() => nodeHost.openSqlite(':memory:')), await runtimeReport(), await pgReport(), await browserHostReport(), await liveReport()]
const cliRun = cliFailures()
const leakRun = leakFailures()
const sampleRun = [...generatedFailures('sample', 'sqlite', SQLITE_ENTRY, SAMPLE_OUTPUT), ...generatedFailures('sample-pg', 'postgres', POSTGRES_ENTRY, PG_SAMPLE_OUTPUT)]
const provenRun = provenFailures()
const doorsRun = doorFailures()
const echoRun = await echoFailures()
const tlsRun = await tlsInjectionFailures()
const cli = [...cliRun, ...sampleRun, ...provenRun, ...doorsRun, ...echoRun, ...tlsRun, ...leakRun]
let total = 7 // the command-line run, the sample run, the proven-annotations run, the doors run, the echo run, the TLS run and the leak check run are one row each
let failed = [cliRun, sampleRun, provenRun, doorsRun, echoRun, tlsRun, leakRun].filter((r) => r.length > 0).length
for (const r of reports) {
  total += r.total
  failed += r.failures.length
  for (const f of r.failures) console.error('FAIL ' + f)
}
for (const f of cli) console.error('FAIL ' + f)
console.log(String(total - failed) + '/' + String(total) + ' rows passed')
process.exitCode = failed === 0 ? 0 : 1
