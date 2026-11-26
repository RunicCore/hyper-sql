#!/usr/bin/env node
// Leak check (spec #shipping): fails when a private name shows up in a file or in any revision, so the publish gate is a search.
//   node scripts/leak-check.js [path...]    the files (a folder is walked) or, with no path, every tracked file of the folder it runs in
//   node scripts/leak-check.js --history    the same search over every revision (git grep), no path
// The private names come from the environment only and are never written to the repository:
//   HYPER_SQL_PRIVATE_NAMES    comma list of project names (a hit is any case, any part of a word)
//   HYPER_SQL_PRIVATE_SCHEMAS  comma list of schema files: each table and column name in their CREATE TABLE, but the common words, is a name (a hit is a whole identifier)
// It also fails on the home path pattern and on the account name (USER; not on CI, where the account is no person).
// A name matches in any case and with or without `_`, `-` and spaces between its letters (price_cents, PriceCents, price cents). A schema name must also be a whole
// identifier. The same decision judges each line, each file path and, with --history, each path that any revision held, each commit (message, author, committer),
// each ref name and each tag (tagger, message). A hit prints as path:line, path:path, revision:path:line, revision:commit or ref:ref, with a name inside a path or a ref masked as ***, so a log
// does not leak it. The last line, on stderr, has counts only. Any error prints the fixed line `leak-check: failed (<step>)`, never its message (it may quote a name).
// A tracked file that is gone from the work tree is read from the index. Exit 0: clean; 1: a hit; 2: wrong arguments or an error.
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { onCI } from '../test/project.js'

const COMMON = new Set(['id', 'name', 'title', 'status', 'type', 'kind', 'value', 'data', 'text', 'body', 'email', 'label', 'count', 'active', 'description', 'created_at', 'updated_at', 'deleted_at'])
const ALLOWED = [/(?<![@\w/.~-])HyperTS(?![\w/-])/g] // the mentions that stay: the name as a plain word (not a package, a path or a variable)
const HOME = '/Users' + '/' // split, so this file does not match itself
let step = 'names'
process.on('uncaughtException', () => { console.error('leak-check: failed (' + step + ')'); process.exit(2) })

const squeeze = (name) => name.toLowerCase().replace(/[_\-\s]/g, '')

function list(key) {
  return (process.env[key] ?? '').split(',').map((s) => s.trim()).filter((s) => s !== '')
}

// The table and column names of the CREATE TABLE statements of a schema file, lower case, but the common words.
function schemaNames(file) {
  const text = readFileSync(file, 'utf8').replace(/--.*$/gm, '')
  const names = []
  for (const m of text.matchAll(/create\s+(?:\w+\s+)?table\s+(?:if\s+not\s+exists\s+)?(?:"?\w+"?\.)?"?(\w+)"?\s*\(/gi)) {
    names.push(m[1])
    let depth = 1
    let part = ''
    for (let i = m.index + m[0].length; i < text.length && depth > 0; i++) { // the parts of the body, split at its top-level commas
      const c = text[i]
      if (c === '(') depth++
      else if (c === ')') depth--
      if (c === ',' && depth === 1 || depth === 0) {
        const column = /^\s*"?(\w+)/.exec(part)
        if (column !== null && !/^(constraint|primary|foreign|unique|check|exclude|like)$/i.test(column[1])) names.push(column[1])
        part = ''
      } else part += c
    }
  }
  return names.map((n) => n.toLowerCase()).filter((n) => n.length >= 3 && !COMMON.has(n))
}

const account = onCI() ? [] : [process.env.USER ?? '']
const names = [HOME, ...list('HYPER_SQL_PRIVATE_NAMES'), ...account].map(squeeze).filter((t) => t.length >= 3)
const identifiers = list('HYPER_SQL_PRIVATE_SCHEMAS').flatMap(schemaNames).map(squeeze)
// The letters of a name in order, with any run of separators between them; git grep takes it as it is (-i -E).
const spread = (name) => [...name].map((c) => (/[a-z0-9]/.test(c) ? c : '\\' + c)).join('[_ -]*')
const LEAK = new RegExp([...names.map(spread), ...(identifiers.length > 0 ? ['(?<![a-z0-9])(?:' + identifiers.map(spread).join('|') + ')(?![a-z0-9])'] : [])].join('|'), 'gi')

// Does the text hold a private name? The one decision of every search: git grep only finds the candidates.
const leaks = (text) => ALLOWED.reduce((s, allowed) => s.replace(allowed, ''), text).search(LEAK) >= 0
const mask = (text) => text.replace(LEAK, '***')

function git(...args) {
  const r = spawnSync('git', args, { encoding: 'utf8', maxBuffer: 1 << 30 })
  if (r.status !== 0 && r.status !== 1) throw new Error('git ' + args[0] + ': ' + r.stderr) // grep exits 1 for no match
  return r.stdout
}

// A file's text; a tracked file that is gone from the work tree gives the text of the index.
function textOf(file) {
  try {
    return readFileSync(file, 'utf8')
  } catch {
    return git('show', ':' + file)
  }
}

function filesUnder(path) {
  if (!statSync(path).isDirectory()) return [path]
  return readdirSync(path, { recursive: true }).map((f) => join(path, f)).filter((f) => !/(^|\/)(\.git|node_modules)\//.test(f) && statSync(f).isFile())
}

const args = process.argv.slice(2)
const history = args.includes('--history')
const paths = args.filter((a) => a !== '--history')
if (paths.some((p) => p.startsWith('--')) || (history && paths.length > 0)) {
  console.error('usage: leak-check.js [path...] | leak-check.js --history')
  process.exit(2)
}
const hits = []
const blocks = (format, ...more) => git(...more, '--format=' + format).split('\x01').slice(1) // the text after each \x01, its first line a key
step = history ? 'history' : 'files'
if (history) {
  const revisions = git('rev-list', '--all').split('\n').filter((r) => r !== '')
  for (const line of git('grep', '-n', '-I', '-i', '-E', ...[...names, ...identifiers].flatMap((n) => ['-e', spread(n)]), ...revisions).split('\n')) {
    const m = /^([0-9a-f]{40}):(.*?):(\d+):(.*)$/.exec(line)
    if (m !== null && leaks(m[4])) hits.push(m[1] + ':' + mask(m[2]) + ':' + m[3])
  }
  for (const path of new Set(git('log', '--all', '--format=', '--name-only', '-z').split('\0'))) if (leaks(path)) hits.push(mask(path) + ':path')
  for (const b of blocks('%x01%H%n%an %ae %cn %ce%n%B', 'log', '--all')) if (leaks(b.slice(41))) hits.push(b.slice(0, 40) + ':commit') // not the hash: a name like cafe is in some
  for (const b of blocks('%01%(refname)%0a%(taggername) %(taggeremail)%0a%(if)%(taggername)%(then)%(contents)%(end)', 'for-each-ref')) if (leaks(b)) hits.push(mask(b.split('\n')[0]) + ':ref')
} else {
  const files = paths.length > 0 ? paths.flatMap(filesUnder) : git('ls-files', '-z').split('\0').filter((f) => f !== '')
  for (const file of files) {
    if (leaks(file)) hits.push(mask(file) + ':path')
    textOf(file).split('\n').forEach((line, i) => { if (leaks(line)) hits.push(mask(file) + ':' + String(i + 1)) })
  }
}
for (const hit of hits) console.log(hit)
console.error('leak-check: ' + String(names.length) + ' terms, ' + String(identifiers.length) + ' identifiers, ' + String(hits.length) + ' hits')
process.exitCode = hits.length > 0 ? 1 : 0
