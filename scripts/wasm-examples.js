#!/usr/bin/env node
// The SQLite examples under the browser Host (spec #shipping, "Examples"), under Node: each folder of examples/sqlite is read into a Map, as the tab holds it, and
//   node scripts/wasm-examples.js [path...]  pulls it with the SQLite WASM build (playground/src/sqlite.ts, through pullThenCheck, the function that the page runs) and compares the lock with the committed sql.lock byte for byte,
//                                            but for the line that names the SQLite version (each lock records its engine's: the WASM build's, and Node's in the committed
//                                            one; the stage gate compares its two locks the same way)
//                                            then runs main.ts's program over a WASM database that holds schema.sql and compares its lines with expected.txt
//                                            (the Run step of the page, playground/src/run.ts: main.ts and the modules that emit wrote, transpiled by TypeScript 6 and loaded from a map, as the tab does)
// The folder walk is scripts/example-folders.js, the files and typings of a folder scripts/tab-project.js. Needs dist/ (`npm run build`).
// Exit 0: every folder passed; 1: a failure, or no folder.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import ts from 'typescript6'
import { fileURLToPath } from 'node:url'
import * as library from '../dist/src/index.js'
import { pullThenCheck } from '../dist/playground/src/pull-check.js'
import { runProgram } from '../dist/playground/src/run.js'
import { wasmSqlite } from '../dist/playground/src/sqlite.js'
import { exampleFolders } from './example-folders.js'
import { folderFiles, outputFailures, readTypings } from './tab-project.js'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const LOCK = 'sql.lock'
const sqlite3 = await sqlite3InitModule()
const doors = { sqlite: () => Promise.resolve(wasmSqlite(sqlite3)), postgres: () => Promise.reject(new Error('a SQLite folder has no Postgres')) }
const typings = readTypings()
const VERSION = /"sqliteVersion": "[^"]*"/
const withoutVersion = (lock) => lock.replace(VERSION, '"sqliteVersion": ""')
const text = (file) => readFileSync(file, 'utf8')

// The failures of one folder (none: it passed).
async function check(dir) {
  const files = folderFiles(dir)
  files.delete(LOCK) // the pull writes its own
  const verdict = await pullThenCheck(ts, files, typings, doors, 'fresh')
  if (verdict.kind === 'refused') return ['the pull is refused: ' + verdict.lines.join(' | ')]
  const failures = []
  const lock = verdict.lock.text
  if (VERSION.exec(lock)?.[0] !== '"sqliteVersion": "' + sqlite3.version.libVersion + '"') failures.push(LOCK + ' does not name SQLite ' + sqlite3.version.libVersion)
  if (withoutVersion(lock) !== withoutVersion(text(join(dir, LOCK)))) failures.push(LOCK + ' differs from the committed one')
  return [...failures, ...outputFailures(dir, await runProgram(ts, files, verdict, doors, library))]
}

const dirs = exampleFolders(process.argv.slice(2).filter((a) => !a.startsWith('--')).map((a) => a.replace(/\/$/, ''))).filter((d) => d.split('/')[1] === 'sqlite')
let failed = dirs.length === 0 ? 1 : 0
if (dirs.length === 0) console.log('FAIL wasm-examples: no folder at examples/sqlite/<feature>')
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
process.exitCode = failed === 0 ? 0 : 1
