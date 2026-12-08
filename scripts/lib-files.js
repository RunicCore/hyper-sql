// The files of a library that a site or a check reads, by path under its root (spec #shipping): shared by scripts/playground.js (what the site copies, and the list that its page
// fetches into the checker's typings) and scripts/tab-check.js (the same list read from disk), so the two cannot name different lib files.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { join, relative } from 'node:path'
import { ABORT_SIGNAL_LIB, LIBS } from '../dist/playground/src/check.js'

const ABORT_SIGNAL_DTS = 'interface AbortSignal { readonly aborted: boolean; readonly reason: any; throwIfAborted(): void; addEventListener(...args: any[]): void; removeEventListener(...args: any[]): void; }\n'

// The files that a .d.ts file of the TS lib names, by `/// <reference lib="es2015" />`.
const libNames = (file, root) => file.endsWith('.d.ts') ? [...readFileSync(file, 'utf8').matchAll(/<reference lib="([\w.-]+)"/g)].map(([, lib = '']) => join(root, 'lib.' + lib + '.d.ts')) : []

// The files of a library, by path under its root: the entries and, step by step, each file that a copied file names (`names(file, root)` gives candidates; one counts only when it exists).
export function closure(root, entries, names) {
  const seen = new Set(entries.map((e) => join(root, e)))
  for (const f of seen) {
    if (!existsSync(f)) throw new Error('missing library file: ' + f)
    for (const n of names(f, root)) if (!relative(root, n).startsWith('..') && existsSync(n) && statSync(n).isFile()) seen.add(n)
  }
  return [...seen].map((f) => relative(root, f))
}

// The lib files that the checker reads (check.ts: LIBS and each file that they reference), under the lib folder of TypeScript 6, in the order that the references reach them.
export const libFiles = (root) => closure(root, [...LIBS], libNames)

// The typings of the in-tab checker (playground/src/pull-check.ts, typingsOf) as text: { lib: { name: text }, package: { path: text } }. The lib files are by name under the lib folder of TypeScript 6,
// the package's own are package.json and dist/src/**/*.d.ts by path from the repository root. The site writes it as typings.json (the page reads it with one fetch), and tab-check, wasm-examples and
// pglite-examples read it from disk. Needs dist/ (`npm run build`); the caller runs at the repository root.
export function typingsManifest() {
  const TS_LIB = 'node_modules/typescript6/lib'
  const text = (file) => readFileSync(file, 'utf8')
  const dts = readdirSync('dist/src', { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name.endsWith('.d.ts')).map((e) => join('dist/src', relative('dist/src', join(e.parentPath, e.name)))).sort()
  return {
    lib: {
      ...Object.fromEntries(libFiles(TS_LIB).map((f) => [f, text(join(TS_LIB, f))])),
      [ABORT_SIGNAL_LIB]: ABORT_SIGNAL_DTS,
    },
    package: Object.fromEntries(['package.json', ...dts].map((f) => [f, text(f)])),
  }
}
