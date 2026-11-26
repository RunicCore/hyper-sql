// The playground half of the site (spec #shipping): static files with no bundler and every URL relative, so a Pages sub-path works. `npm run site` builds the docs first (VitePress, which empties the site folder)
// and then runs this script.
//   node scripts/playground.js    rewrites <site folder>/playground/ (scripts/site.js: dist/site, git-ignored); needs dist/ (`npm run build`, which `npm run site` runs first)
//   presets.json         one preset for each folder under examples/sqlite, examples/postgres, examples/errors and examples/type-errors: { group, section, name, title, summary, dialect, files }, in section order
//     group     the folder under examples/ (sqlite, postgres, errors, type-errors); with name it is the folder's key
//     section   the heading of the preset in the page's list: an example's topic (scripts/example-catalog.js), or an error folder's section (SECTIONS)
//     title     an example's or an error folder's short title (scripts/example-catalog.js)
//     summary   an example's line (the catalog), or the first sentence of the text after an error folder's `Error:` line
//     dialect   what the folder's options name (scripts/example-folders.js), null for an error folder whose error is its options
//     files     { relativePath: text } for every file of the folder (schema.sql, src/*, main.ts, tsconfig.json, expected.txt, sql.lock, any other .ts), but README.md
//     examples/host/* is left out: its folders import node modules, and the tab has none.
//   pglite/ sqlite-wasm/ typescript/ monaco/   the files of each library that a page loads, copied from node_modules: the entry files and each file that they name
//                        (the .map files, the .cjs builds, the PGlite extensions and the Monaco languages that nothing names stay out); typescript.js is a classic script
//   typings.json         { lib: { name: text }, package: { path: text } }: the lib files of the default lib and the package's own typings (package.json and dist/src/**/*.d.ts), as text, which the
//                        in-tab checker reads (scripts/lib-files.js, typingsManifest); one file, so the page makes one request
//   app/                 the package (dist/src) and the tab code (dist/playground/src) as plain JS, as tsc emits them; the paths between the two stay as in the repository
//   versions.json        the version of each library and of the package
//   index.html           the page (playground/site, copied as it is): the toolbar (the example picker, SQLite or Postgres choice, status, Pull, Run, help), a Monaco tab for each file and a read-only one
//                        for each module that the last check emitted, and the tabs Problems (the lines of the pull and the checker) and Output (the lines of program()); its code is app/playground/src/page.js
// It fails when the count of presets is not the count of folders, and when scripts/leak-check.js finds a hit in the whole site folder (the docs too).
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MESSAGES, errorCode } from '../dist/src/mapper/problems.js'
import { PULL_MESSAGES } from '../dist/src/pull/messages.js'
import { entryOf, errorTitleOf } from './example-catalog.js'
import { dialectOf, exampleFolders } from './example-folders.js'
import { closure, typingsManifest } from './lib-files.js'
import { isPresetFolder, siteDir } from './site.js'

process.chdir(fileURLToPath(new URL('..', import.meta.url)))
const SITE = relative('.', siteDir) // relative: the leak check reads a path that holds the home folder as a hit
const OUT = join(SITE, 'playground')

const SKIPPED = 'README.md' // the folder's note for a reader of the repository, not a part of the program

// The files of a folder, by path relative to it, in path order.
const filesOf = (dir) => readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile() && e.name !== SKIPPED).map((e) => relative(dir, join(e.parentPath, e.name))).sort()

// The sections of the error folders, after the topics of the examples: the group type-errors (the TypeScript errors of main.ts), or for a folder of errors/ the family of its message id
// (the part of the folder name before the first '-', as in skills/hyper-sql/references/problems.md). The list shows the sections in this order. A family that is not here stops the build.
const SECTIONS = [
  ['type-errors', 'Errors: TypeScript in main.ts'],
  ['errors/unclosed', 'Errors: SQL syntax & structure'],
  ['errors/shape', 'Errors: SQL syntax & structure'],
  ['errors/typing', 'Errors: SQL syntax & structure'],
  ['errors/annotation', 'Errors: annotations'],
  ['errors/annotate', 'Errors: missing type annotations'],
  ['errors/part', 'Errors: optional blocks, flags & sorts'],
  ['errors/pull', 'Errors: database pull'],
  ['errors/option', 'Errors: project setup'],
  ['errors/lock', 'Errors: project setup'],
]
const EXAMPLE_GROUPS = ['sqlite', 'postgres']

// The first sentence of a text (its first paragraph, on one line, without backticks), or all of the paragraph when it has no end of a sentence: a full stop that is not part of "..",
// and that a space and a letter other than a lower case one follow, or the end ("e.g. x" and "a ... b" go on).
const sentenceOf = (text) => {
  const line = (text.trim().split(/\n\s*\n/)[0] ?? '').replace(/`/g, '').replace(/\s+/g, ' ')
  return /^.*?(?<!\.)[.!?](?=\s+[^a-z]|$)/.exec(line)?.[0] ?? line
}

const CODE_OF = new Map([...MESSAGES, ...PULL_MESSAGES].map((r) => [r.id, errorCode(r.code)]))

// The place, title and summary of a folder's preset. `order` sorts the list: the examples by the catalog, then the error sections, each folder by name.
const describe = (dir, group, name) => {
  if (EXAMPLE_GROUPS.includes(group)) return entryOf(group, name)
  const key = group === 'errors' ? group + '/' + name.slice(0, name.indexOf('-')) : group
  const at = SECTIONS.findIndex(([k]) => k === key)
  if (at < 0) throw new Error(dir + ': no section for ' + key + ' in scripts/playground.js')
  const readme = /^Error: .+\n([^]*)$/m.exec(readFileSync(join(dir, 'README.md'), 'utf8'))
  if (readme === null) throw new Error(dir + '/README.md: no Error: line')
  let title = errorTitleOf(group, name)
  if (group === 'errors') {
    const code = CODE_OF.get(name)
    if (code === undefined) throw new Error(dir + ': no error code for ' + name)
    title = code + ' — ' + title
  }
  return { topic: SECTIONS[at][1], order: 1e6 + at, title, summary: sentenceOf(readme[1] ?? '') }
}

const presetOf = (dir) => {
  const [, group, name] = dir.split('/')
  const { topic, order, title, summary } = describe(dir, group, name)
  return { group, section: topic, order, name, title, summary, dialect: dialectOf(dir), files: Object.fromEntries(filesOf(dir).map((f) => [f, readFileSync(join(dir, f), 'utf8')])) }
}

const dirs = exampleFolders([]).filter(isPresetFolder)
const presets = dirs.map(presetOf).sort((a, b) => a.order - b.order || a.name.localeCompare(b.name) || a.group.localeCompare(b.group)).map(({ order: _, ...p }) => p)
rmSync(OUT, { recursive: true, force: true }) // a file of an earlier build never stays
mkdirSync(OUT, { recursive: true })
const file = join(OUT, 'presets.json')
writeFileSync(file, '[\n' + presets.map((p) => JSON.stringify(p)).join(',\n') + '\n]\n') // one preset on a line, so a leak-check hit names its preset
const written = JSON.parse(readFileSync(file, 'utf8')).length
const counts = Object.entries(Object.groupBy(presets, (p) => p.group)).map(([g, ps]) => g + ' ' + String(ps.length)).join(', ')
console.log(file + ': ' + String(written) + ' presets (' + counts + '), ' + String(dirs.length) + ' folders')

// The files that a copied file names. A JS file names a file by a string: './chunk.js', '../worker' (an AMD module id, no extension), 'vs/loader' (an id from the
// library root), 'sqlite3.wasm'. A candidate counts only when the file exists in the library (closure, scripts/lib-files.js).
const jsNames = (file, root) => {
  if (!/\.m?js$/.test(file)) return []
  const literal = /["'`]((?:\.{1,2}\/|vs\/|assets\/)[\w./-]+|[\w-]+\.(?:m?js|wasm|data))!?["'`]/g
  return [...readFileSync(file, 'utf8').matchAll(literal)].flatMap(([, name = '']) => [join(dirname(file), name), join(dirname(file), name) + '.js', join(root, name) + '.js'])
}

const NODE = 'node_modules'
const LIBRARIES = [ // the folder in the site, the package, the folder of its files that the page loads, the entry files, where more files are named
  { to: 'pglite', pkg: '@electric-sql/pglite', root: 'dist', entries: ['index.js'], names: jsNames },
  { to: 'sqlite-wasm', pkg: '@sqlite.org/sqlite-wasm', root: 'dist', entries: ['index.mjs'], names: jsNames },
  { to: 'typescript', pkg: 'typescript6', root: 'lib', entries: ['typescript.js'], names: () => [] },
  { to: 'monaco', pkg: 'monaco-editor', root: 'min', entries: ['vs/loader.js', 'vs/nls.messages-loader.js', 'vs/editor/editor.main.js', 'vs/editor/editor.main.css'], names: jsNames },
]
const versionOf = (pkgDir) => JSON.parse(readFileSync(join(pkgDir, 'package.json'), 'utf8')).version
const versions = { 'hyper-sql': versionOf('.') }
const copied = {} // the files of each library in the site, by folder
for (const { to, pkg, root, entries, names } of LIBRARIES) {
  const from = join(NODE, pkg, root)
  copied[to] = closure(from, entries, names)
  for (const f of copied[to]) cpSync(join(from, f), join(OUT, to, f))
  versions[to] = versionOf(join(NODE, pkg))
}
writeFileSync(join(OUT, 'versions.json'), JSON.stringify(versions, null, 2) + '\n')

const copyTree = (from, to, keep) => cpSync(from, to, { recursive: true, filter: (f) => statSync(f).isDirectory() || keep(f) })
writeFileSync(join(OUT, 'typings.json'), JSON.stringify(typingsManifest()) + '\n')
copyTree('dist/src', join(OUT, 'app/src'), (f) => f.endsWith('.js'))
copyTree('dist/playground/src', join(OUT, 'app/playground/src'), (f) => f.endsWith('.js'))
cpSync('playground/site', OUT, { recursive: true })

let failed = dirs.length === 0 || written !== dirs.length
if (failed) console.log('FAIL playground: ' + String(written) + ' presets for ' + String(dirs.length) + ' folders')
const all = readdirSync(SITE, { recursive: true, withFileTypes: true }).filter((e) => e.isFile())
console.log(SITE + ': ' + String(all.length) + ' files, ' + (all.reduce((n, e) => n + statSync(join(e.parentPath, e.name)).size, 0) / 1e6).toFixed(1) + ' MB')
if (spawnSync(process.execPath, ['scripts/leak-check.js', SITE], { stdio: 'inherit' }).status !== 0) failed = true
process.exitCode = failed ? 1 : 0
