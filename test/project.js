// What the test runner and the example runner (scripts/examples.js) share: the project of a folder of .sql files turned into modules that tsc checks, and a
// run on a Postgres server. Node only. Needs dist/ (`npm run build`) for the generated modules' imports.
import { spawnSync } from 'node:child_process'
import { mkdirSync, readFileSync, readdirSync, symlinkSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import pg from 'pg'
import { nodeHost } from '../bin/host.js'
import { Mapper, encodeFrame, parseOptions, readFrames } from '../src/mapper/protocol.ts'
import { readDatabaseUrl } from '../src/pull/pg/session.ts'
import { inSchema, messageOf, wireLink } from '../playground/src/pg-link.ts'

export const ROOT = new URL('..', import.meta.url).pathname.replace(/\/$/, '')

// The module of each .sql file of the project in `dir`, from the real mapper loop over the pull's lock.
/** @param {import('../src/mapper/protocol.ts').MapperOptions} options */
function mappedModules(dir, sqlFiles, options) {
  const out = []
  const mapper = new Mapper({ ...nodeHost, write: (bytes) => { out.push(bytes) } }, '0.0.0')
  const send = (id, method, params) => mapper.feed(encodeFrame(JSON.stringify({ jsonrpc: '2.0', id, method, params })))
  send(1, 'initialize', { protocolVersion: 1, positionEncodings: ['utf-16'] })
  send(2, 'openProject', { configFileName: dir + '/tsconfig.json', projectHandle: 'h', options, compilerOptions: {} })
  sqlFiles.forEach((file, i) => send(3 + i, 'transform', { fileName: dir + '/' + file, content: readFileSync(dir + '/' + file, 'utf8'), projectHandle: 'h' }))
  const results = out.flatMap((bytes) => readFrames(bytes).bodies.map((body) => body.result))
  return sqlFiles.map((file, i) => [file, results[2 + i]])
}

// The mapper options of a project that sets only its dialect and schema: the validated object, with every other option at its default (the one parse that the mapper
// itself runs). A project that sets more gets its options from the pull's `plan`.
export function defaultOptions(dialect, schema) {
  const parsed = parseOptions({ dialect, schema })
  if (parsed.kind !== 'ok') throw new Error('bad project options: ' + JSON.stringify(parsed.problems))
  return parsed.options
}

// The project in `dir` (the schema file `options.schema` and queries in src/): pull it, write the generated module next to each .sql file, and check them
// with tsc (strict, noUncheckedIndexedAccess) from `main`. The project is built with exactly `options`, the validated options of its tsconfig. Gives the tsc result, or a failure.
/** @param {import('../src/mapper/protocol.ts').MapperOptions} options */
export function generatedProject(dir, main, options) {
  const { dialect, schema } = options
  mkdirSync(dir + '/node_modules/@exprtlabs', { recursive: true })
  symlinkSync(ROOT, dir + '/node_modules/@exprtlabs/hyper-sql')
  writeFileSync(join(dir, 'tsconfig.json'), JSON.stringify({ contentMappers: [{ package: '@exprtlabs/hyper-sql', extensions: ['.sql'], options }] }))
  if (dialect === 'sqlite') { // a Postgres project has its lock committed: a pull needs a server
    const pulled = spawnSync('node', [ROOT + '/bin/hyper-sql.js', 'pull'], { cwd: dir, encoding: 'utf8' })
    if (pulled.status !== 0) return { failure: 'pull: ' + pulled.stderr + pulled.stdout }
  }
  const sql = [schema, ...readdirSync(dir + '/src').filter((f) => f.endsWith('.sql')).map((f) => 'src/' + f)]
  for (const [file, module] of mappedModules(dir, sql, options)) {
    if (module === undefined) return { failure: 'no module for ' + file }
    writeFileSync(join(dir, file + '.ts'), module.text)
  }
  const tsconfig = { compilerOptions: { target: 'ES2022', lib: ['ES2022', 'ESNext.Disposable', 'DOM'], module: 'ESNext', moduleResolution: 'Bundler', strict: true, noUncheckedIndexedAccess: true, noUnusedLocals: true, noEmit: true, allowImportingTsExtensions: true, types: [] }, files: [main, ...sql.map((f) => f + '.ts')] }
  writeFileSync(join(dir, 'tsconfig.check.json'), JSON.stringify(tsconfig))
  return { tsc: spawnSync(process.env.TSC ?? 'tsc', ['-p', 'tsconfig.check.json'], { cwd: dir, encoding: 'utf8' }) }
}

// The ssl option of pg for each sslmode of the URL: the closed set that readDatabaseUrl reads (disable, require: any certificate, verify-full).
function sslOf(mode) {
  switch (mode) {
    case 'disable': return false
    case 'require': return { rejectUnauthorized: false }
    case 'verify-full': return { rejectUnauthorized: true }
    default: throw new Error('unknown sslmode ' + mode)
  }
}

// A connected pg 8 client (the real driver, a devDependency: nothing in src/ imports it) for `connection`. Gives { client, simple, close, lost }: the client is a PgClient (pg's own
// query call), `simple` runs plain SQL (more than one statement is fine) and gives { kind: 'error', message } when the server refuses it, and `lost` gives the first error that the
// connection raised on its own (an idle connection that the server ended), or undefined: pg emits it as an event, which would end the process if nothing listened.
export async function pgLink(c) {
  const client = new pg.Client({ host: c.host, port: c.port, user: c.user, password: c.password, database: c.database, ssl: sslOf(c.sslMode) })
  let lost
  client.on('error', (e) => { lost ??= e })
  await client.connect()
  return {
    client,
    simple: (sql) => client.query(sql).then(() => ({ kind: 'rows' }), (e) => ({ kind: 'error', message: messageOf(e) })),
    close: () => client.end(),
    lost: () => lost,
  }
}

// The clients that a Postgres program can run over: the closed set that `onPostgres` takes by name.
const LINKS = { wire: (c) => wireLink(nodeHost, c), pg: pgLink }
export const PG_DRIVERS = Object.keys(LINKS)

// `inSchema` (playground/src/pg-link.ts, the run that the page's Run button makes) on the server that `url` names, over the client that `driver` (a name of PG_DRIVERS) says; a URL that is refused or a connection that does not open is a { failure }.
export async function onPostgres(url, schema, driver, body) {
  const read = readDatabaseUrl(url)
  if (read.kind === 'bad') return { failure: read.message }
  const open = LINKS[driver]
  if (open === undefined) throw new Error('unknown Postgres driver ' + driver + ' (one of ' + PG_DRIVERS.join(', ') + ')')
  let link
  try {
    link = await open(read.connection)
  } catch (e) {
    return { failure: messageOf(e) }
  }
  return inSchema(link, schema, nodeHost, body)
}

// Is this run on CI? CI is set and is neither empty nor false.
export const onCI = () => process.env.CI !== undefined && process.env.CI !== '' && process.env.CI !== 'false'
