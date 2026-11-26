// The page's pull and check over each example project held in memory, as the tab holds it (spec #shipping, "Examples"), under Node:
//   node scripts/tab-check.js [path...]  reads each folder of examples/ into a Map and gives it to playground/src/pull-check.ts, the one function that the page runs too: the pull on the
//                                        dialect of the folder's options (SQLite WASM or PGlite), then TypeScript 6 as a language service (playground/src/check.ts, with the pull's `emit` for the
//                                        .sql imports). An example folder gives no line; an error folder (examples/errors, examples/type-errors) gives the lines of its expected.txt: the pull's refusal, or a Problem as `file.sql: message`
//                                        placed at its SQL text through the mapper's spans, or a TypeScript error in tsc's own line form (`main.ts(15,33): error TS2561: ...`), or the refusal of a lock that is missing, unreadable or stale. The pull's own lock is
//                                        dropped (`held`: the check reads the lock that the folder holds, as a preset that has just been picked does). Then one planted error (a key that the Params of a
//                                        query does not have, in a copy of the first folder's main.ts) must be reported at its own position after a pull that keeps its lock (`fresh`, as the page's Pull
//                                        does), and one Problem at its mark in the .sql text.
// The folder as the tab holds it and the typings that the tab fetches are read from disk by scripts/tab-project.js. Needs dist/ (`npm run build`).
// Exit 0: every folder matched; 1: a failure, or no folder.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PGlite } from '@electric-sql/pglite'
import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import ts from 'typescript6'
import { diagnosticLine, linesOf, pullThenCheck } from '../dist/playground/src/pull-check.js'
import { pgliteDoor } from '../dist/playground/src/pglite.js'
import { wasmSqlite } from '../dist/playground/src/sqlite.js'
import { ERROR_GROUPS, exampleFolders, isErrorFolder } from './example-folders.js'
import { folderFiles as projectOf, readTypings } from './tab-project.js'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const text = (file) => readFileSync(file, 'utf8')

const typings = readTypings()
const sqlite3 = await sqlite3InitModule()
const db = await PGlite.create()
const doors = { sqlite: () => Promise.resolve(wasmSqlite(sqlite3)), postgres: (entropy) => Promise.resolve(pgliteDoor(db, entropy)) }

// The lines that a folder must give: none for an example, and the lines of expected.txt for an error folder.
const wantOf = (dir) => (isErrorFolder(dir) ? text(join(dir, 'expected.txt')).split('\n').filter((l) => l !== '') : [])

const dirs = exampleFolders(process.argv.slice(2).filter((a) => !a.startsWith('--')).map((a) => a.replace(/\/$/, ''))).filter((d) => ['sqlite', 'postgres', ...ERROR_GROUPS].includes(d.split('/')[1]))
let failed = dirs.length === 0 ? 1 : 0
if (dirs.length === 0) console.log('FAIL tab-check: no folder at examples/<dialect>/<feature>')
for (const dir of dirs) {
  const want = wantOf(dir)
  const got = linesOf(await pullThenCheck(ts, projectOf(dir), typings, doors, 'held'))
  if (got.join('\n') === want.join('\n')) console.log('ok ' + dir + ': ' + String(got.length) + (isErrorFolder(dir) ? ' lines as expected.txt' : ' errors'))
  else {
    failed++
    console.log('FAIL ' + dir + '\nwanted:' + (want.length === 0 ? ' none' : '\n' + want.join('\n')) + '\ngot:' + (got.length === 0 ? ' none' : '\n' + got.join('\n')))
  }
}

// The planted error: `isbn` of the first query's Params becomes `isbnn`.
const planted = projectOf('examples/sqlite/one-statement')
const main = planted.get('main.ts') ?? ''
const at = main.indexOf('isbn: ')
const before = main.slice(0, at).split('\n')
planted.set('main.ts', main.slice(0, at) + 'isbnn: ' + main.slice(at + 'isbn: '.length))
const verdict = await pullThenCheck(ts, planted, typings, doors, 'fresh')
const found = verdict.kind === 'checked' && verdict.result.kind === 'checked' ? verdict.result.diagnostics : []
const first = found[0]
if (at < 0 || found.length !== 1 || first === undefined || first.file !== 'main.ts' || first.line !== before.length || first.column !== (before[before.length - 1] ?? '').length + 1 || first.start !== at) {
  failed++
  console.log('FAIL planted error: wanted one error at main.ts:' + String(before.length) + ':' + String((before[before.length - 1] ?? '').length + 1) + ', got ' + (linesOf(verdict).join(' | ') || 'none'))
} else console.log('ok planted error: ' + diagnosticLine(first))

// A Problem is placed at its SQL text: `/*if :max*/ has no /*end*/` of examples/errors/part-unclosed is the mark itself.
const unclosed = projectOf('examples/errors/part-unclosed')
const sql = unclosed.get('src/query.sql') ?? ''
const mark = sql.indexOf('/*if :max*/')
const unclosedVerdict = await pullThenCheck(ts, unclosed, typings, doors, 'held')
const problem = unclosedVerdict.kind === 'checked' && unclosedVerdict.result.kind === 'checked' ? unclosedVerdict.result.diagnostics[0] : undefined
const markColumn = mark - (sql.lastIndexOf('\n', mark - 1) + 1) + 1 // part-unclosed has the mark on its first line
if (mark < 0 || problem === undefined || problem.kind !== 'problem' || problem.file !== 'src/query.sql' || problem.start !== mark || problem.line !== 1 || problem.column !== markColumn) {
  failed++
  console.log('FAIL problem position: wanted src/query.sql:1:' + String(markColumn) + ' (offset ' + String(mark) + '), got ' + (problem === undefined ? 'none' : diagnosticLine(problem) + ' at ' + String(problem.start)))
} else console.log('ok problem position: ' + diagnosticLine(problem).slice(0, 40) + ' at src/query.sql:1:' + String(problem.column))
console.log(String(dirs.length - failed) + ' of ' + String(dirs.length) + ' folders match, ' + (failed === 0 ? 'planted error and Problem position found' : String(failed) + ' failed, see above'))
await db.close()
process.exitCode = failed === 0 ? 0 : 1
