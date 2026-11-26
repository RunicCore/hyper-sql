#!/usr/bin/env node
// Skill link check (spec #shipping, "Agent skill"): every relative link in skills/hyper-sql/**/*.md must resolve to a file that the package ships (a path under an
// entry of the `files` field of package.json), so a link works in the repository and in node_modules/@exprtlabs/hyper-sql alike. It also fails on the text `@hyperts` in those files and in README.md (whose links to docs/ are for the repository page).
// A link with a #fragment fails (anchors are not checked, so the skill does not use them).
//   node scripts/skill-links.js    exit 1 and name each broken link as file:line. Run by scripts/examples.js at its end.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join, relative, resolve } from 'node:path'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const shipped = JSON.parse(readFileSync(ROOT + 'package.json', 'utf8')).files
const walk = (dir) => readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(join(dir, e.name)) : e.name.endsWith('.md') ? [join(dir, e.name)] : []))
const skill = walk(ROOT + 'skills/hyper-sql')
const docs = [...skill, ROOT + 'README.md']
let links = 0

const problems = []
for (const file of docs) {
  const where = (i) => relative(ROOT, file) + ':' + String(i + 1)
  readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
    if (line.includes('@hyperts')) problems.push(where(i) + ': the text @hyperts is not for a published file')
    if (!skill.includes(file)) return
    for (const m of line.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1] ?? ''
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue // a URL
      if (target.includes('#')) { problems.push(where(i) + ': ' + target + ' has an anchor, which this check does not read'); continue }
      links++
      const path = resolve(dirname(file), target)
      const inside = relative(ROOT, path)
      if (!existsSync(path) || !statSync(path).isFile()) problems.push(where(i) + ': ' + m[1] + ' is no file')
      else if (!shipped.some((s) => inside === s || inside.startsWith(s + '/'))) problems.push(where(i) + ': ' + m[1] + ' is a file that the package does not ship (package.json files)')
    }
  })
}
for (const p of problems) console.log('FAIL ' + p)
if (problems.length === 0) console.log('ok skill links: ' + String(links) + ' links in ' + String(skill.length) + ' files')
process.exitCode = problems.length === 0 ? 0 : 1
