#!/usr/bin/env node
// Example runner (spec #shipping, "Examples"): each folder examples/<dialect>/<feature>/ is a test.
//   node scripts/examples.js [path...]  for each folder (or only the folders under the paths): the project options, `hyper-sql pull` on a copy, `hyper-sql pull --check`,
//                                       tsc (strict) on the generated modules, run main.ts through the module hook (bin/register.js), compare with expected.txt
//   node scripts/examples.js --update   pull and rewrite sql.lock, and rewrite expected.txt from the run
// The folders are the directories two levels under examples/, and each holds main.ts, expected.txt and sql.lock (--update makes the last two), schema.sql, src/*.sql
// and a tsconfig.json whose contentMappers options name the dialect and the schema file. No folder is a failure.
// A folder under examples/errors/ or examples/type-errors/ is an error folder (an error in the .sql file, the pull or the project setup; or a TypeScript error in main.ts, in tsc's own
// line form `main.ts(15,33): error TS2561: ...`): it passes when exactly one step fails and the lines of that step are those of its expected.txt (paths made relative to
// the folder), and fails when every step passes. Any other folder fails when a step fails. --update writes the failing step's lines to an error folder's expected.txt, and leaves
// its sql.lock alone (it is a fixture: make it with `hyper-sql pull` in the folder). An error folder has no sql.lock when its error is the lock or comes before the lock check:
// the options, the lock itself, and the pull's refusals (unclosed text, a table that is not STRICT, a query that the database refuses).
// main.ts exports `program`, and imports no node module (only a folder of the Host kind may). It returns the lines to print, or a promise of them:
//   SQLite    program(db)  db: the database (:memory:) that holds schema.sql, with exec; main.ts wraps it with sqlite(db)
//   Postgres  program(db)  db: postgres(client) over a session in a schema of its own (a unique name) that holds schema.sql, dropped after the run;
//             the client is the package's own wire client, but for the folders of PG_DRIVER_OF it is a pg 8 client (pg.Client)
// A Postgres folder needs PGURL (the URL of a role with a password); its pull takes the same URL as DATABASE_URL. Without PGURL it is skipped, and on CI (CI is set) it fails.
// The folder walk and the options read are scripts/example-folders.js (scripts/playground.js reads the same).
// tsc is `TSC` or the one on the PATH (npm run puts node_modules/.bin there). After the folders it runs the leak check on examples/.
// It ends with scripts/leak-check.js on examples/, scripts/problems.js --check (the error folders against the message lists and skills/hyper-sql/references/problems.md) and
// scripts/skill-links.js (each link of the skill resolves to a shipped file), scripts/wasm-examples.js (each SQLite folder pulled and run through the browser Host over SQLite WASM),
// scripts/pglite-examples.js (each Postgres folder pulled and run through the browser Host over PGlite) and scripts/tab-check.js (the page's pull and
// TypeScript 6 check over each folder, error folders included, held in memory: the lines of expected.txt, and one planted error and one Problem at their positions).
// Needs dist/ (`npm run build`). Exit 0: all passed or skipped; 1: a failure.
import '../bin/register.js'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { nodeHost } from '../bin/host.js'
import { postgres } from '../dist/src/index.js'
import { problemMessage } from '../dist/src/mapper/problems.js'
import { run } from '../dist/src/pull/cli.js'
import { generatedProject, onCI, onPostgres } from '../test/project.js'
import { exampleFolders, isErrorFolder, projectOf } from './example-folders.js'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const update = process.argv.includes('--update')
const host = { ...nodeHost, env: (name) => (name === 'DATABASE_URL' ? process.env.PGURL : process.env[name]) }

// The dirs two levels under examples/, or only those under the paths that the arguments name.
const folders = () => exampleFolders(process.argv.slice(2).filter((a) => !a.startsWith('--')).map((a) => a.replace(/\/$/, '')))

// The Postgres client that a folder's program runs over, by folder: a name of PG_DRIVERS (test/project.js). The folders not listed run over the package's own wire client.
const PG_DRIVER_OF = { 'examples/host/node-pg': 'pg' }
const driverOf = (dir) => PG_DRIVER_OF[dir] ?? 'wire'

// What a folder must do, from its path: a folder of an error group (ERROR_GROUPS) fails one step with the lines of its expected.txt; any other folder passes every step.
const expectOf = (dir) => (isErrorFolder(dir) ? 'error' : 'output')

// The text of a failing step, the same on every run. The temp copy's path is the folder's own. A mapper Problem (tsc's TS2344 on the Problem type of a generated `x.sql.ts`) is
// `x.sql: <message>`, so a line holds the Problem text and the .sql file, not a position in generated code. The other tsc lines of a file that has a Problem are its cascades,
// and are dropped; the tsc lines of any other file stay as they are, so a new error that is no Problem still shows.
const PROBLEM = /^(\S+\.sql)\.ts\(\d+,\d+\): error TS2344: (.*)$/
function problemOf(line) {
  const found = PROBLEM.exec(line)
  const message = found === null ? undefined : problemMessage(found[2])
  return found === null || message === undefined ? undefined : found[1] + ': ' + message
}
function stable(copy, lines) {
  let file // the file of a tsc line; the lines under it (indented) belong to it
  const entries = lines.flatMap((l) => l.replaceAll(copy + '/', '').replaceAll(copy, '.').split('\n')).filter((l) => l !== '').map((line) => {
    file = /^(\S+)\(\d+,\d+\): /.exec(line)?.[1] ?? file
    return { file, line, problem: problemOf(line) }
  })
  const withProblem = new Set(entries.filter((e) => e.problem !== undefined).map((e) => e.file))
  return entries.filter((e) => e.problem !== undefined || !withProblem.has(e.file)).map((e) => e.problem ?? e.line)
}

// Runs the steps of one folder, in order: the project options; the pull on a copy, which needs no lock, so the pull's own refusals (unclosed text, a table that is not STRICT, a
// query that the database refuses) show with the folder's lock left alone; the committed lock (an error folder's lock is a fixture, so --update leaves it); the tsc check of the
// generated modules; main.ts. Gives { kind: 'error', lines } at the first step that fails, { kind: 'output', lines } when all pass, or null when the database is not there.
async function steps(dir, expect) {
  const planned = projectOf(dir)
  if (planned.kind === 'refused') return { kind: 'error', lines: planned.result.err }
  const { dialect, schema } = planned.options
  if (dialect === 'postgres' && process.env.PGURL === undefined) return onCI() ? { kind: 'error', lines: ['PGURL is not set on CI'] } : null
  const copy = realpathSync(mkdtempSync(join(tmpdir(), 'hyper-sql-example-')))
  try {
    cpSync(dir, copy, { recursive: true })
    const pulled = await run(host, ['pull'], copy)
    if (pulled.code !== 0) return { kind: 'error', lines: stable(copy, pulled.err) }
    const locked = await run(host, update && expect === 'output' ? ['pull'] : ['pull', '--check'], dir)
    if (locked.code !== 0) return { kind: 'error', lines: locked.err }
    const built = generatedProject(copy, 'main.ts', planned.options)
    if (built.failure !== undefined) return { kind: 'error', lines: stable(copy, [built.failure]) }
    if (built.tsc.status !== 0) return { kind: 'error', lines: stable(copy, [built.tsc.stdout, built.tsc.stderr]) }
  } finally {
    rmSync(copy, { recursive: true, force: true })
  }
  const { program } = await import(pathToFileURL(join(dir, 'main.ts')).href)
  const schemaText = readFileSync(join(dir, schema), 'utf8')
  if (dialect === 'sqlite') {
    const db = new DatabaseSync(':memory:')
    db.exec(schemaText)
    return { kind: 'output', lines: await program(db) }
  }
  const ran = await onPostgres(process.env.PGURL, schemaText, driverOf(dir), (client) => program(postgres(client)))
  return ran.failure !== undefined ? { kind: 'error', lines: [ran.failure] } : { kind: 'output', lines: ran.value }
}

// The failures of one folder (none: it passed), or null when its database is not there.
async function check(dir) {
  const expect = expectOf(dir)
  const needed = ['main.ts', ...(update ? [] : ['expected.txt']), ...(expect === 'output' && !update ? ['sql.lock'] : [])] // an error folder's lock may be missing: that is the error of the lock folder
  const missing = needed.filter((f) => nodeHost.readText(join(dir, f)) === undefined)
  if (missing.length > 0) return ['missing: ' + missing.join(', ')]
  const result = await steps(dir, expect)
  if (result === null) return null
  const lines = result.kind === 'error' && result.lines.length === 0 ? ['a step failed with no output'] : result.lines // a failing step is never an empty text
  if (result.kind !== expect) return expect === 'error' ? ['expected an error: every step passed'] : lines
  const got = lines.map((l) => l + '\n').join('')
  if (update) writeFileSync(join(dir, 'expected.txt'), got)
  const want = nodeHost.readText(join(dir, 'expected.txt'))
  return got === want ? [] : ['expected.txt:\n' + want + 'run gave:\n' + got]
}

const dirs = folders()
let failed = dirs.length === 0 ? 1 : 0
if (dirs.length === 0) console.log('FAIL examples: no folder at examples/<dialect>/<feature>')
for (const dir of dirs) {
  const failures = await check(dir).catch((e) => ['threw ' + (e instanceof Error ? e.message : String(e))])
  if (failures === null) console.log('skip ' + dir + ': PGURL is not set')
  else if (failures.length === 0) console.log('ok ' + dir)
  else {
    failed++
    console.log('FAIL ' + dir)
    for (const f of failures) console.log(f)
  }
}
if (spawnSync(process.execPath, ['scripts/leak-check.js', 'examples'], { stdio: 'inherit' }).status !== 0) failed++
if (spawnSync(process.execPath, ['scripts/problems.js', '--check'], { stdio: 'inherit' }).status !== 0) failed++
for (const script of ['skill-links', 'wasm-examples', 'pglite-examples', 'tab-check']) if (spawnSync(process.execPath, ['scripts/' + script + '.js'], { stdio: 'inherit' }).status !== 0) failed++
process.exitCode = failed === 0 ? 0 : 1
