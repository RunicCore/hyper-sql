// The pull and then the check of a project held in memory (T-98): the one wiring that the page and scripts/tab-check.js share. The pull runs on the dialect that the project's own options name,
// through a door that the caller loads: SQLite WASM (sqlite.ts) or PGlite (pglite.ts). Both are parameters, as the `ts` module of check.ts is, so no program that builds natively reaches them.
// A project is a Map from a path (from its folder) to its text; the folder is PROJECT in the checker's Map. The input is never changed: the pull writes its lock into a copy, and the verdict
// holds the lock for a caller that keeps it.
import type { Host } from '../../src/host.ts'
import type { Dialect } from '../../src/mapper/dialect.ts'
import { resolvePath } from '../../src/mapper/paths.ts'
import { assertNever } from '../../src/never.ts'
import { plan } from '../../src/pull/cli.ts'
import { pull } from '../../src/pull/pull.ts'
import { LIB_DIR, checkProject } from './check.ts'
import type { CheckDiagnostic, Checked } from './check.ts'
import { memoryFiles } from './files.ts'
import { browserHost } from './host.ts'
import { fillRandom } from './random.ts'
import type ts from 'typescript6'

type Entropy = Pick<Host, 'sha256' | 'randomBytes'>

// The folder of a project in the checker's Map, and where the typings of the package are in it (typings: the lib files at LIB_DIR of check.ts, and these).
export const PROJECT = '/project'
export const PACKAGE_DIR = PROJECT + '/node_modules/@exprtlabs/hyper-sql'

// The checker's typings as one Map: the lib files by name (under LIB_DIR) and the package's by path (under PACKAGE_DIR), which are the two parts of the site's typings.json.
export function typingsOf(lib: Readonly<Record<string, string>>, pkg: Readonly<Record<string, string>>): Map<string, string> {
  return new Map([...Object.entries(lib).map(([name, text]) => [LIB_DIR + '/' + name, text] as const), ...Object.entries(pkg).map(([name, text]) => [PACKAGE_DIR + '/' + name, text] as const)])
}

// The doors to the two databases. Each loads its library once (the caller keeps it) when the first project of its dialect is pulled.
export interface Doors {
  readonly sqlite: () => Promise<Host['openSqlite']>
  readonly postgres: (entropy: Entropy) => Promise<Pick<Host, 'connect' | 'env'>>
}

// Which lock the check reads: the one that this pull wrote (`fresh`: the page's Pull and a pull after an edit), or the one that the project holds (`held`: a preset that has just been
// picked, which shows what the pull would refuse and what a lock that is missing or stale gives, and the pull's lock is dropped).
export type Lock = 'fresh' | 'held'

export type Verdict =
  | { readonly kind: 'refused'; readonly lines: readonly string[] } // the options or the pull is refused: its lines, and nothing was checked
  | { readonly kind: 'checked'; readonly dialect: Dialect; readonly schema: string; readonly lock: { readonly path: string; readonly text: string }; readonly tables: number; readonly statements: number; readonly result: Checked } // `schema`: the text of the schema file, which a Run applies to its database; `lock`: what the pull wrote, from the project folder

// The Host of a project in `files` on its dialect, over the doors.
export async function hostFor(dialect: Dialect, files: Map<string, string>, doors: Doors): Promise<Host> {
  switch (dialect) {
    case 'sqlite': return browserHost(files, fillRandom, await doors.sqlite())
    case 'postgres': {
      const tab = browserHost(files, fillRandom, () => undefined)
      return { ...tab, ...(await doors.postgres(tab)) }
    }
    default: return assertNever(dialect)
  }
}

export async function pullThenCheck(tsModule: typeof ts, project: ReadonlyMap<string, string>, typings: ReadonlyMap<string, string>, doors: Doors, read: Lock): Promise<Verdict> {
  const held = new Map([...project].map(([path, text]) => [PROJECT + '/' + path, text]))
  const pulling = new Map(held)
  const planned = plan(memoryFiles(held), ['pull'], PROJECT)
  if (planned.kind === 'refused') return { kind: 'refused', lines: planned.result.err }
  const { options, covers, dir } = planned
  const pulled = await pull(await hostFor(options.dialect, pulling, doors), options, covers, dir)
  if (pulled.kind === 'refused') return pulled
  const lockPath = resolvePath(dir, options.lock)
  const text = pulling.get(lockPath)
  if (text === undefined) return { kind: 'refused', lines: ['the pull wrote no ' + options.lock] }
  const schema = held.get(resolvePath(dir, options.schema))
  if (schema === undefined) return { kind: 'refused', lines: ['no ' + options.schema + ' in the project'] }
  return { kind: 'checked', dialect: options.dialect, schema, lock: { path: lockPath.slice(dir.length + 1), text }, tables: pulled.tables, statements: pulled.statements, result: checkProject(tsModule, read === 'fresh' ? pulling : held, typings, dir) }
}

// A Problem is one line of expected.txt, `file.sql: message`; any other error is a TypeScript line in the form that tsc prints, `main.ts(15,33): error TS2561: message`, which is
// also what scripts/examples.js reads from tsc, so one expected.txt (examples/type-errors) is checked by both.
export function diagnosticLine(d: CheckDiagnostic): string {
  return d.kind === 'problem' ? d.file + ': ' + d.message : d.file + '(' + String(d.line) + ',' + String(d.column) + '): error TS' + String(d.code) + ': ' + d.message
}

// A place in a project file for an editor marker: a diagnostic of the check, or a refusal line that names a file of the project (`file:line:column: message`, or `file: message`
// and `file is ...` at the file's first line). A refusal line that names no file of the project (a missing lock, a table name) has no place: it shows in the lines only.
export interface Place {
  readonly file: string // from the project folder
  readonly line: number // 1-based
  readonly column: number // 1-based
  readonly message: string
}
const REFUSAL = /^(?:HSQL\d+:\s*)?([^\s:]+)(?::(\d+):(\d+))?:?\s/
export function placesOf(verdict: Verdict, files: ReadonlySet<string>): readonly Place[] {
  if (verdict.kind === 'checked' && verdict.result.kind === 'checked') {
    return verdict.result.diagnostics.map((d) => ({ file: d.file, line: d.line, column: d.column, message: d.kind === 'problem' ? d.message : 'TS' + String(d.code) + ': ' + d.message }))
  }
  return linesOf(verdict).flatMap((message) => {
    const found = REFUSAL.exec(message)
    const file = found?.[1]
    return file === undefined || !files.has(file) ? [] : [{ file, line: Number(found?.[2] ?? 1), column: Number(found?.[3] ?? 1), message }]
  })
}

// The lines of the verdict as an expected.txt of examples/errors/<folder> or examples/type-errors/<folder> holds them: the refusal's lines, or the checker's (the errors that name no file, then each diagnostic), none when it passed.
export function linesOf(verdict: Verdict): readonly string[] {
  if (verdict.kind === 'refused') return verdict.lines
  const { result } = verdict
  return result.kind === 'refused' ? result.lines : [...result.global, ...result.diagnostics.map(diagnosticLine)]
}
