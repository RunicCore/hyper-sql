#!/usr/bin/env node
// The Postgres examples under the browser Host (spec #shipping, "Examples"), under Node: each folder of examples/postgres is read into a Map, as the tab holds it, and
//   node scripts/pglite-examples.js [path...]  pulls it over PGlite (playground/src/pglite.ts: the pull's own Session on a socket that PGlite answers, through pullThenCheck, the function that the page runs) and compares the lock with the
//                                              committed sql.lock byte for byte (a Postgres lock names no server version, so nothing is left out of the comparison)
//                                              then runs main.ts's program over postgres(client) on the same socket (the package's wire client, playground/src/pg-client.ts), in
//                                              a schema of its own that holds schema.sql, and compares its lines with expected.txt (the Run step of the page, playground/src/run.ts:
//                                              main.ts and the modules that emit wrote, transpiled by TypeScript 6 and loaded from a map, as the tab does)
//                                              then one more row: a pull whose ROLLBACK PGlite rejects (the socket must roll back when its session ends) leaves no open transaction behind
// The folder walk is scripts/example-folders.js, the files and typings of a folder scripts/tab-project.js. Needs dist/ (`npm run build`). Exit 0: every folder passed; 1: a failure, or no folder.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { PGlite } from '@electric-sql/pglite'
import ts from 'typescript6'
import { fileURLToPath } from 'node:url'
import * as library from '../dist/src/index.js'
import { pgliteDoor } from '../dist/playground/src/pglite.js'
import { pullThenCheck } from '../dist/playground/src/pull-check.js'
import { runProgram } from '../dist/playground/src/run.js'
import { exampleFolders } from './example-folders.js'
import { folderFiles, outputFailures, readTypings } from './tab-project.js'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const LOCK = 'sql.lock'
const db = await PGlite.create()
const typings = readTypings()
const text = (file) => readFileSync(file, 'utf8')

// The doors over `protocol` (an object with execProtocolRaw: the PGlite instance, or a wrapper of it).
const doorsOver = (protocol) => ({ sqlite: () => Promise.reject(new Error('a Postgres folder has no SQLite')), postgres: (entropy) => Promise.resolve(pgliteDoor(protocol, entropy)) })

// The files of a folder, as the tab holds them but for the lock (the pull writes its own), and what the page's pull and check make of them over `protocol`.
async function pullOn(dir, protocol) {
  const files = folderFiles(dir)
  files.delete(LOCK)
  const doors = doorsOver(protocol)
  return { files, doors, verdict: await pullThenCheck(ts, files, typings, doors, 'fresh') }
}

// The failures of one folder (none: it passed).
async function check(dir) {
  const { files, doors, verdict } = await pullOn(dir, db)
  if (verdict.kind === 'refused') return ['the pull is refused: ' + verdict.lines.join(' | ')]
  const failures = []
  if (verdict.lock.text !== text(join(dir, LOCK))) failures.push(LOCK + ' differs from the committed one:\n' + verdict.lock.text)
  return [...failures, ...outputFailures(dir, await runProgram(ts, files, verdict, doors, library))]
}

const dirs = exampleFolders(process.argv.slice(2).filter((a) => !a.startsWith('--')).map((a) => a.replace(/\/$/, ''))).filter((d) => d.split('/')[1] === 'postgres')
let failed = dirs.length === 0 ? 1 : 0
if (dirs.length === 0) console.log('FAIL pglite-examples: no folder at examples/postgres/<feature>')
for (const dir of dirs) {
  const failures = await check(dir).catch((e) => ['threw ' + (e instanceof Error ? e.stack : String(e))])
  if (failures.length === 0) console.log('ok ' + dir + ': lock equal, output equal')
  else {
    failed++
    console.log('FAIL ' + dir)
    for (const f of failures) console.log(f)
  }
}
console.log(String(dirs.length - failed) + ' of ' + String(dirs.length) + ' folders pass')

// A ROLLBACK that PGlite rejects fails the pull. The instance outlives the session, so the transaction stays open unless the socket rolls it back when the session ends: the next pull then
// refuses with `schema "hyper_sql_pull" already exists`.
const first = dirs[0]
if (first !== undefined) {
  let rejected = false
  const flaky = { execProtocolRaw: (frame) => (!rejected && frame[0] === 81 && new TextDecoder().decode(frame.subarray(5)).startsWith('ROLLBACK') ? ((rejected = true), Promise.reject(new Error('rejected ROLLBACK'))) : db.execProtocolRaw(frame)) }
  const failing = (await pullOn(first, flaky)).verdict
  const next = (await pullOn(first, db)).verdict
  if (!rejected || failing.kind !== 'refused' || next.kind !== 'checked') {
    failed++
    console.log('FAIL rollback: wanted a refused pull and then a written one on ' + first + ', got ' + failing.kind + ' (rejected: ' + String(rejected) + ') and ' + (next.kind === 'refused' ? next.lines.join(' | ') : next.kind))
  } else console.log('ok rollback: the pull after a rejected ROLLBACK is written')
}
await db.close()
process.exitCode = failed === 0 ? 0 : 1
