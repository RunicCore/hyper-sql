#!/usr/bin/env node
// Pack verification: checks npm pack --dry-run --json includes every required file and dist/src has 0 relative .ts specifiers.
import { spawnSync } from 'node:child_process'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import { findRelativeTsSpecifiers } from './fix-dts-extensions.js'

const ROOT = fileURLToPath(new URL('..', import.meta.url))
const REQUIRED = [
  'package.json', 'README.md', 'API.md', 'LICENSE',
  'bin/hyper-sql.js', 'bin/mapper.js', 'bin/register.js',
  'dist/src/index.js', 'dist/src/index.d.ts', 'dist/src/check.js', 'dist/src/check.d.ts',
  'skills/hyper-sql/SKILL.md',
]

const problems = []
const run = spawnSync('npm', ['pack', '--dry-run', '--json'], { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 24 })
if (run.status !== 0) {
  problems.push('npm pack --dry-run --json exited ' + String(run.status) + (run.stderr ? ': ' + run.stderr.trim() : ''))
}
let packed = []
if (problems.length === 0) {
  const raw = run.stdout.trim()
  const start = raw.startsWith('[') ? 0 : raw.indexOf('\n[') + 1
  if (!raw.startsWith('[') && start === 0) problems.push('npm pack --dry-run --json produced no JSON array')
  else {
    const info = JSON.parse(raw.slice(start))
    packed = (info[0]?.files ?? []).map((f) => f.path)
    const packedSet = new Set(packed)
    for (const req of REQUIRED) if (!packedSet.has(req)) problems.push('missing packed file: ' + req)
    const exampleFiles = packed.filter((p) => p.startsWith('examples/'))
    if (exampleFiles.length > 0) problems.push('packed tarball must not include examples/ (' + String(exampleFiles.length) + ' file(s), e.g. ' + exampleFiles[0] + ')')
  }
}

const distFiles = readdirSync(join(ROOT, 'dist/src'), { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile() && (e.name.endsWith('.d.ts') || e.name.endsWith('.js')))
  .map((e) => join(e.parentPath, e.name))
  .sort()
let dtsCount = 0
let tsSpecifiers = 0
for (const file of distFiles) {
  if (file.endsWith('.d.ts')) dtsCount++
  const matches = findRelativeTsSpecifiers(readFileSync(file, 'utf8'))
  if (matches.length > 0) {
    tsSpecifiers += matches.length
    problems.push(relative(ROOT, file) + ': found ' + String(matches.length) + ' relative .ts specifier(s): ' + matches.join(', '))
  }
}

const typesDts = join(ROOT, 'dist/src/runtime/types.d.ts')
if (!readFileSync(typesDts, 'utf8').includes('/// <reference lib="esnext.disposable" />')) {
  problems.push('dist/src/runtime/types.d.ts: missing /// <reference lib="esnext.disposable" />')
}

for (const p of problems) console.log('FAIL ' + p)
if (problems.length === 0) console.log('verify-pack: ok (' + String(packed.length) + ' files packed, ' + String(dtsCount) + ' .d.ts files, ' + String(tsSpecifiers) + ' .ts specifiers)')
process.exitCode = problems.length === 0 ? 0 : 1
