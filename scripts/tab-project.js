// What the scripts that run the page's code under Node (tab-check.js, wasm-examples.js, pglite-examples.js) read from disk the way the tab holds it (spec #shipping, "Examples"): a folder as a
// Map from its relative path to its text, and the checker's typings (scripts/lib-files.js, typingsManifest: the lib files and the package's .d.ts files, as the site's typings.json holds them).
// Needs dist/ (`npm run build`).
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { typingsOf } from '../dist/playground/src/pull-check.js'
import { typingsManifest } from './lib-files.js'

const text = (file) => readFileSync(file, 'utf8')
const filesUnder = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => join(e.parentPath, e.name))

// The files of a folder, as a project of the tab: path from the folder to text.
export const folderFiles = (dir) => new Map(filesUnder(dir).map((f) => [relative(dir, f), text(f)]))

// The typings that the tab fetches: read once by the caller and given to every check.
export const readTypings = () => {
  const { lib, package: pkg } = typingsManifest()
  return typingsOf(lib, pkg)
}

// The failures of a Run over an example folder: what it printed against the folder's expected.txt (none: it matched).
export function outputFailures(dir, ran) {
  if (ran.kind === 'failed') return [ran.message]
  const got = ran.lines.map((l) => l + '\n').join('')
  const want = text(join(dir, 'expected.txt'))
  return got === want ? [] : ['expected.txt:\n' + want + 'run gave:\n' + got]
}
