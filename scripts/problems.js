#!/usr/bin/env node
// Problem list (spec #shipping, "Agent skill"): skills/hyper-sql/references/problems.md, one section for each row of the message lists (MESSAGES in src/mapper/problems.ts,
// PULL_MESSAGES in src/pull/messages.ts): the id, the message as the list renders it, and the README of the row's folder under examples/errors/ (the Error line, the meaning, the
// Fix) with a link to the folder's README.md (a file, so it resolves from the repository and from the installed package: scripts/skill-links.js checks it). An id with no folder has a row in examples/errors/README.md instead, and the section shows its reason and no link. The id is the folder name,
// so no second map exists.
//   node scripts/problems.js          write the file
//   node scripts/problems.js --check  exit 1 and name each difference: an id with neither a folder nor a README row (or with both, or twice), a folder or README row whose id is in no list,
//                                     a folder with no README.md, and each section that differs from the file. (That the Error line of a folder is exact is scripts/examples.js's check.)
// Needs dist/ (`npm run build`).
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { MESSAGES, errorCode } from '../dist/src/mapper/problems.js'
import { PULL_MESSAGES } from '../dist/src/pull/messages.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const ERRORS = ROOT + 'examples/errors/'
const OUT = ROOT + 'skills/hyper-sql/references/problems.md'
const rows = [...MESSAGES, ...PULL_MESSAGES].sort((a, b) => a.code - b.code)
const ids = new Set(rows.map((r) => r.id))
const folders = new Set(readdirSync(ERRORS, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name))
const reasons = new Map([...readFileSync(ERRORS + 'README.md', 'utf8').matchAll(/^\| `([a-z-]+)` \| (.*) \|$/gm)].map((m) => [m[1], m[2]]))

const problems = []
if (ids.size !== rows.length) problems.push('an id is in the lists twice')
if (new Set(rows.map((r) => r.code)).size !== rows.length) problems.push('a numeric code is in the lists twice')
for (const r of rows) if (!r.text.startsWith(errorCode(r.code) + ': ')) problems.push(r.id + ': message does not start with ' + errorCode(r.code) + ': ')
for (const id of ids) {
  if (!folders.has(id) && !reasons.has(id)) problems.push(id + ': no folder in examples/errors/ and no row in examples/errors/README.md')
  if (folders.has(id) && reasons.has(id)) problems.push(id + ': has a folder and a row in examples/errors/README.md: remove the row')
  if (folders.has(id) && !existsSync(ERRORS + id + '/README.md')) problems.push(id + ': examples/errors/' + id + '/README.md is missing')
}
for (const f of folders) if (!ids.has(f)) problems.push('examples/errors/' + f + ': no message in the lists has this id')
for (const id of reasons.keys()) if (!ids.has(id)) problems.push('examples/errors/README.md: no message in the lists has the id ' + id)

const FALLBACK_FILE = {
  'pull-not-strict': 'schema.sql',
  'pull-no-schema': 'tsconfig.json',
  'lock-unreadable': 'sql.lock',
  'lock-missing': 'src/query.sql',
}
const isFile = (p) => existsSync(p) && statSync(p).isFile()

function codeBlock(id) {
  const expectedPath = ERRORS + id + '/expected.txt'
  const first = isFile(expectedPath) ? readFileSync(expectedPath, 'utf8').split('\n')[0].replace(/^HSQL\d+:\s*/, '').split(':')[0] : ''
  const rel = first !== '' && isFile(ERRORS + id + '/' + first) ? first : FALLBACK_FILE[id]
  if (rel === undefined || !isFile(ERRORS + id + '/' + rel)) {
    problems.push(id + ': cannot resolve failing file from expected.txt or FALLBACK_FILE')
    return ''
  }
  const lang = rel.endsWith('.sql') ? 'sql' : rel.endsWith('.json') || rel.endsWith('.lock') ? 'json' : 'text'
  const content = readFileSync(ERRORS + id + '/' + rel, 'utf8')
  return 'File: `' + rel + '`\n\n```' + lang + '\n' + content.trimEnd() + '\n```\n\n'
}

function section(r) {
  const head = '## ' + errorCode(r.code) + ' — ' + r.id + '\n\nMessage: `' + r.text.replaceAll('\n', ' / ') + '`\n\n' // a message of two lines prints as one
  if (reasons.has(r.id)) return head + 'No example: ' + reasons.get(r.id) + '\n\n'
  const readme = readFileSync(ERRORS + r.id + '/README.md', 'utf8').split('\n').slice(2).join('\n').trim() // without its title line
  if (!/^Error: /m.test(readme)) {
    problems.push(r.id + ': examples/errors/' + r.id + '/README.md has no Error: line')
    return ''
  }
  const code = codeBlock(r.id)
  const printed = readme.replace(/^Error: (.*)$/m, (_m, line) => 'Example output: `' + line.replaceAll('`', "'") + '`\n\n' + code.trimEnd()) // the line and failing file of this example, apart from the general form above
  return head + printed + '\n\nExample: [examples/errors/' + r.id + '](https://github.com/RunicCore/hyper-sql/blob/master/examples/errors/' + r.id + '/README.md)\n\n'
}

const check = process.argv[2] === '--check'
if (process.argv.length > 3 || (process.argv.length === 3 && !check)) problems.push('usage: problems.js [--check]')
if (problems.length === 0) {
  const firstCode = rows[0] ? errorCode(rows[0].code) : 'HSQL0000'
  const lastCode = rows[rows.length - 1] ? errorCode(rows[rows.length - 1].code) : 'HSQL0000'
  const text = '# Problems\n\nGenerated by `node scripts/problems.js` from the mapper/pull message lists and each folder\'s `README.md` under `examples/errors/`—do not edit by hand. Entries are ordered by error code (`' + firstCode + '`–`' + lastCode + '`). Each section shows the error template (`x`, `p`, and `t` stand for your names), the failing code, why it happens, how to fix it, and a link to a minimal reproduction.\n\n' + rows.map(section).join('')
  if (problems.length === 0 && !check) {
    mkdirSync(OUT.slice(0, OUT.lastIndexOf('/')), { recursive: true })
    writeFileSync(OUT, text)
  } else if (problems.length === 0) {
    const parts = (t) => new Map(t.split(/^## (?=HSQL\d+ — [a-z-]+\n\nMessage: `)/m).map((p, i) => [i === 0 ? '(top)' : p.split('\n')[0], p]))
    if (!existsSync(OUT)) problems.push('problems.md is missing: run node scripts/problems.js')
    else {
      const have = parts(readFileSync(OUT, 'utf8'))
      const want = parts(text)
      for (const id of new Set([...want.keys(), ...have.keys()])) if (want.get(id) !== have.get(id)) problems.push('problems.md differs at ' + id + ': run node scripts/problems.js')
      if (problems.length === 0 && [...want.keys()].join() !== [...have.keys()].join()) problems.push('problems.md has its sections in another order: run node scripts/problems.js')
    }
  }
}
for (const p of problems) console.log('FAIL ' + p)
process.exitCode = problems.length === 0 ? 0 : 1
