// Run (T-99): main.ts of a checked project, run over a database of its dialect that holds its schema file. The one function that the page's Run button and scripts/wasm-examples.js and
// scripts/pglite-examples.js call. There is no bundler: the project's TypeScript files and the modules that emit wrote (check.ts) are turned into CommonJS by TypeScript 6 and loaded from a
// map by a small `require`; the only module that is not in the map is the package, which the caller passes in. TypeScript 6 and the package are parameters, as in check.ts, so no program that
// builds natively reaches them. A Postgres run is pg-link.ts's inSchema over the pull's own Session on the socket of the dialect's door (a PGlite instance in the tab).
import type ts from 'typescript6'
import type * as hyperSql from '../../src/index.ts'
import type { Host } from '../../src/host.ts'
import type { Dialect } from '../../src/mapper/dialect.ts'
import { resolvePath } from '../../src/mapper/paths.ts'
import { assertNever } from '../../src/never.ts'
import { DATABASE_URL, readDatabaseUrl } from '../../src/pull/pg/session.ts'
import { sqlImport } from './check.ts'
import { inSchema, messageOf, wireLink } from './pg-link.ts'
import { PROJECT, hostFor, linesOf as pullCheckLines } from './pull-check.ts'
import type { Doors, Verdict } from './pull-check.ts'

export type Library = typeof hyperSql

export type Ran =
  | { readonly kind: 'ran'; readonly lines: readonly string[] } // the lines that program() returned
  | { readonly kind: 'failed'; readonly message: string } // nothing ran (the pull or the check reported something), or the program or its database failed

// A run that did not finish: what the page prints in its Output and what the scripts report.
const failed = (why: string): Ran => ({ kind: 'failed', message: 'run failed: ' + why })
const isStrings = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === 'string')
const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null

// The modules of a project as a map from path to what each exports. `files` are the TypeScript files by path (the project folder is PROJECT); `library` is the only module that none of them holds.
function loader(tsModule: typeof ts, files: ReadonlyMap<string, string>, library: Library): (path: string) => unknown {
  const loaded = new Map<string, unknown>()
  const options: ts.CompilerOptions = { target: tsModule.ScriptTarget.ES2022, module: tsModule.ModuleKind.CommonJS }
  const load = (path: string): unknown => {
    const done = loaded.get(path)
    if (done !== undefined) return done
    const text = files.get(path)
    if (text === undefined) throw new Error(path + ' is not in the project')
    const module: { exports: unknown } = { exports: {} }
    loaded.set(path, module.exports)
    const require = (specifier: string): unknown => {
      if (specifier === '@exprtlabs/hyper-sql') return library
      if (!specifier.startsWith('.')) throw new Error(path + ' imports ' + specifier + ', which the tab has not')
      return load(sqlImport(path, specifier) ?? resolvePath(path.slice(0, path.lastIndexOf('/')), specifier))
    }
    new Function('require', 'module', 'exports', tsModule.transpileModule(text, { compilerOptions: options, fileName: path }).outputText)(require, module, module.exports)
    loaded.set(path, module.exports)
    return module.exports
  }
  return load
}

type Program = (db: unknown) => unknown

// The program file of a project, from its folder: Run runs its `program`.
export const MAIN = 'main.ts'

// `program` of the module main.ts, as a function that takes the database.
function programOf(exported: unknown): Program {
  const program = isRecord(exported) ? exported['program'] : undefined
  if (typeof program !== 'function') throw new Error('main.ts exports no function program')
  return (db) => program(db)
}

// What program() gave, when it is the lines of text that a run prints.
function linesOf(value: unknown): readonly string[] {
  if (!isStrings(value)) throw new Error('program() did not return lines of text')
  return value
}

// main.ts of `project` (its files from the project folder: `verdict` came from pullThenCheck over this same project), over a database of the verdict's dialect that holds the project's schema file.
// A run is only made when the pull and the check had nothing to report: the lines of an example's expected.txt are what program() returns, and a project with problems has no such lines.
export async function runProgram(tsModule: typeof ts, project: ReadonlyMap<string, string>, verdict: Verdict, doors: Doors, library: Library): Promise<Ran> {
  const problems = pullCheckLines(verdict)
  if (verdict.kind === 'refused' || verdict.result.kind === 'refused' || problems.length > 0) return { kind: 'failed', message: 'not run: the pull or the check reports\n' + problems.join('\n') }
  try {
    const files = new Map([...project, ...verdict.result.generated].map(([path, text]) => [PROJECT + '/' + path, text]))
    const program = programOf(loader(tsModule, files, library)(PROJECT + '/' + MAIN))
    return await runOn(verdict.dialect, await hostFor(verdict.dialect, new Map(), doors), verdict.schema, program, library)
  } catch (e) {
    return failed(messageOf(e))
  }
}

async function runOn(dialect: Dialect, host: Host, schema: string, program: Program, library: Library): Promise<Ran> {
  switch (dialect) {
    case 'sqlite': {
      const db = host.openSqlite(':memory:')
      if (db === undefined) return failed('this host has no SQLite')
      try {
        db.exec(schema)
        return { kind: 'ran', lines: linesOf(await program(db)) }
      } finally {
        db.close()
      }
    }
    case 'postgres': {
      const read = readDatabaseUrl(host.env(DATABASE_URL) ?? '')
      if (read.kind === 'bad') return failed(read.message)
      const ran = await inSchema(await wireLink(host, read.connection), schema, host, async (client) => linesOf(await program(library.postgres(client))))
      return ran.failure === undefined ? { kind: 'ran', lines: ran.value } : failed(ran.failure)
    }
    default: return assertNever(dialect)
  }
}
