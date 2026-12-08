// TypeScript 6 over a project held in memory (T-93): the checker of the tab, and of scripts/tab-check.js under Node. TypeScript 6 has no content mapper, so a project
// with `.sql` imports gets the other door of the package: `hyper-sql emit` (the pull's own `emit`) writes `<file>.sql.gen.ts` next to each .sql file, here into a copy of the
// project's Map, and an import of `x.sql` resolves to `x.sql.gen.ts`. The `ts` module is a parameter, as the random source of host.ts is: this file holds only a type import,
// so nothing that builds natively reaches TypeScript 6. The lib files and the package typings are `typings` (paths to text), read in place and never copied.
import type ts from 'typescript6'
import { resolvePath } from '../../src/mapper/paths.ts'
import { lineColumn } from '../../src/mapper/place.ts'
import { problemMessage } from '../../src/mapper/problems.ts'
import { originalPlace } from '../../src/mapper/spans.ts'
import { plan } from '../../src/pull/cli.ts'
import { GEN_SUFFIX, emit } from '../../src/pull/virtual.ts'
import { memoryFiles } from './files.ts'
import { sha256 } from './host.ts'

type TS = typeof ts

// Where the lib files must be in `typings`: lib.es2022.d.ts, lib.esnext.disposable.d.ts, and each file that they reference, plus the minimal AbortSignal lib.
export const LIB_DIR = '/lib'
export const LIB = 'lib.es2022.d.ts'
export const LIBS = ['lib.es2022.d.ts', 'lib.esnext.disposable.d.ts'] as const
export const ABORT_SIGNAL_LIB = 'lib.abort-signal.d.ts'

// An error in a generated module is placed in its .sql file by the mapper's spans (originalPlace): `file` is the .sql file, and `start`, `line` and `column` are in its text.
// A `problem` is a finding of the mapper (a Problem<"message"> that failed its constraint): its `message` is the mapper's message, not TypeScript's error text.
export interface CheckDiagnostic {
  readonly kind: 'problem' | 'error'
  readonly file: string // from the project folder
  readonly start: number
  readonly line: number // 1-based
  readonly column: number // 1-based
  readonly code: number
  readonly message: string
}

export type Checked =
  | { readonly kind: 'refused'; readonly lines: readonly string[] } // the project options, or the lock, or the emit is refused: the lines of `hyper-sql emit`
  | { readonly kind: 'checked'; readonly diagnostics: readonly CheckDiagnostic[]; readonly global: readonly string[]; readonly generated: ReadonlyMap<string, string> } // `global`: the errors that name no file (a missing lib); `generated`: the modules that emit wrote, from the project folder

// The path of the module that a `.sql` import names (`x.sql` is emitted as `x.sql.gen.ts` next to it), or undefined for any other import. The checker resolves such an import by it, and the
// Run step (run.ts) loads the module by it.
export function sqlImport(containing: string, specifier: string): string | undefined {
  return specifier.endsWith('.sql') ? resolvePath(containing.slice(0, containing.lastIndexOf('/')), specifier) + GEN_SUFFIX : undefined
}

// The diagnostics of each .ts file of `project`, whose folder is `dir` (the tsconfig.json of the project is at dir/tsconfig.json, and each key of `project` is under dir). The project is
// not changed. Strict, as `tsc` in the example folders is. `typings`: the lib files at LIB_DIR and the types of each package that the project imports, as node_modules/<name> under dir.
export function checkProject(tsModule: TS, project: ReadonlyMap<string, string>, typings: ReadonlyMap<string, string>, dir: string): Checked {
  const work = new Map(project)
  const files = { ...memoryFiles(work), sha256 }
  const planned = plan(files, ['emit'], dir)
  if (planned.kind === 'refused') return { kind: 'refused', lines: planned.result.err }
  const emitted = emit(files, planned.options, planned.covers, dir)
  if (emitted.kind === 'refused') return emitted
  const read = (name: string): string | undefined => work.get(name) ?? typings.get(name)
  const options: ts.CompilerOptions = {
    target: tsModule.ScriptTarget.ES2022, module: tsModule.ModuleKind.ESNext, moduleResolution: tsModule.ModuleResolutionKind.Bundler,
    strict: true, noUncheckedIndexedAccess: true, noErrorTruncation: true, noEmit: true, allowImportingTsExtensions: true, lib: [...LIBS, ABORT_SIGNAL_LIB], types: [],
  }
  const resolution: ts.ModuleResolutionHost = { fileExists: (name) => read(name) !== undefined, readFile: read, getCurrentDirectory: () => dir }
  const host: ts.LanguageServiceHost = {
    getCompilationSettings: () => options,
    getScriptFileNames: () => [...work.keys()].filter((name) => name.endsWith('.ts')),
    getScriptVersion: () => '1',
    getScriptSnapshot: (name) => {
      const text = read(name)
      return text === undefined ? undefined : tsModule.ScriptSnapshot.fromString(text)
    },
    getCurrentDirectory: () => dir,
    getDefaultLibFileName: () => LIB_DIR + '/' + LIB,
    fileExists: resolution.fileExists,
    readFile: read,
    resolveModuleNameLiterals: (literals, containing) => literals.map((literal) => {
      const resolvedFileName = sqlImport(containing, literal.text)
      if (resolvedFileName === undefined) return tsModule.resolveModuleName(literal.text, containing, options, resolution)
      return { resolvedModule: work.has(resolvedFileName) ? { resolvedFileName, extension: tsModule.Extension.Ts, isExternalLibraryImport: false } : undefined }
    }),
  }
  const service = tsModule.createLanguageService(host)
  try {
    const diagnostics: CheckDiagnostic[] = []
    for (const name of host.getScriptFileNames()) {
      const mapping = emitted.spans.get(name)
      for (const d of [...service.getSyntacticDiagnostics(name), ...service.getSemanticDiagnostics(name)]) {
        const text = tsModule.flattenDiagnosticMessageText(d.messageText, '\n')
        const problem = mapping === undefined ? undefined : problemMessage(text)
        const found = { kind: problem === undefined ? 'error' : 'problem', code: d.code, message: problem ?? text } as const
        if (mapping === undefined) {
          const { line, character } = d.file === undefined || d.start === undefined ? { line: 0, character: 0 } : d.file.getLineAndCharacterOfPosition(d.start)
          diagnostics.push({ ...found, file: name.slice(dir.length + 1), start: d.start ?? 0, line: line + 1, column: character + 1 })
        } else {
          const sqlName = name.slice(0, name.length - GEN_SUFFIX.length)
          const start = originalPlace(mapping, d.start ?? 0, d.length ?? 0).start
          const { line, column } = lineColumn(work.get(sqlName) ?? '', start)
          diagnostics.push({ ...found, file: sqlName.slice(dir.length + 1), start, line, column })
        }
      }
    }
    // The other errors of a .sql file that has a Problem follow from it (a column that the Problem leaves untyped), so only the Problem shows.
    const withProblem = new Set(diagnostics.filter((d) => d.kind === 'problem').map((d) => d.file))
    const generated = new Map([...emitted.spans.keys()].flatMap((name) => { const text = work.get(name); return text === undefined ? [] : [[name.slice(dir.length + 1), text] as const] }))
    return { kind: 'checked', diagnostics: diagnostics.filter((d) => d.kind === 'problem' || !withProblem.has(d.file)), global: service.getCompilerOptionsDiagnostics().map((d) => tsModule.flattenDiagnosticMessageText(d.messageText, '\n')), generated }
  } finally {
    service.dispose()
  }
}
