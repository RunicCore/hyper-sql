#!/usr/bin/env node
// Character-level lexical scanner that finds and rewrites relative `.ts` module specifiers
// to `.js` in emitted `dist/src/**/*.d.ts` declaration files. Zero dependencies, zero regexes.
import { readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

function isWhitespace(code) {
  return code === 32 || code === 9 || code === 10 || code === 13 || code === 12 || code === 11
}

function isIdentStart(code) {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36
}

function isIdentContinue(code) {
  return isIdentStart(code) || (code >= 48 && code <= 57)
}

function isRelativeTsSpecifier(spec) {
  return (spec.startsWith('./') || spec.startsWith('../')) && spec.endsWith('.ts') && !spec.endsWith('.d.ts')
}

function scanRelativeTsSpecifiers(source, onMatch) {
  const len = source.length
  let i = 0
  let expectSpecifier = 'none'
  let prevNonWs = 0

  while (i < len) {
    const ch = source.charCodeAt(i)

    if (isWhitespace(ch)) {
      i += 1
      continue
    }

    // Line comment: // ... \n
    if (ch === 47 && i + 1 < len && source.charCodeAt(i + 1) === 47) {
      i += 2
      while (i < len && source.charCodeAt(i) !== 10) i += 1
      continue
    }

    // Block comment: /* ... */
    if (ch === 47 && i + 1 < len && source.charCodeAt(i + 1) === 42) {
      i += 2
      let closed = false
      while (i + 1 < len) {
        if (source.charCodeAt(i) === 42 && source.charCodeAt(i + 1) === 47) {
          i += 2
          closed = true
          break
        }
        i += 1
      }
      if (!closed) i = len
      continue
    }

    // String literal: '...' or "..."
    if (ch === 39 || ch === 34) {
      const quote = ch
      const strStart = i
      i += 1
      while (i < len) {
        const sc = source.charCodeAt(i)
        if (sc === 92) {
          i += 2
          continue
        }
        if (sc === quote) {
          i += 1
          break
        }
        i += 1
      }
      const strEnd = i
      if (expectSpecifier !== 'none' && strEnd >= strStart + 2 && source.charCodeAt(strEnd - 1) === quote) {
        const inner = source.slice(strStart + 1, strEnd - 1)
        if (isRelativeTsSpecifier(inner)) onMatch(strStart + 1, strEnd - 1, inner)
      }
      expectSpecifier = 'none'
      prevNonWs = quote
      continue
    }

    // Template literal: `...`
    if (ch === 96) {
      i += 1
      while (i < len) {
        const tc = source.charCodeAt(i)
        if (tc === 92) {
          i += 2
          continue
        }
        if (tc === 96) {
          i += 1
          break
        }
        i += 1
      }
      expectSpecifier = 'none'
      prevNonWs = 96
      continue
    }

    // Identifier / keyword
    if (isIdentStart(ch)) {
      const idStart = i
      i += 1
      while (i < len && isIdentContinue(source.charCodeAt(i))) i += 1
      const ident = source.slice(idStart, i)
      if (prevNonWs !== 46) {
        if (ident === 'from') expectSpecifier = 'after-from'
        else if (ident === 'import') expectSpecifier = 'after-import'
        else expectSpecifier = 'none'
      } else {
        expectSpecifier = 'none'
      }
      prevNonWs = source.charCodeAt(i - 1)
      continue
    }

    // Punctuation: '(' after import -> import('...')
    if (expectSpecifier === 'after-import' && ch === 40) expectSpecifier = 'after-import-paren'
    else expectSpecifier = 'none'
    prevNonWs = ch
    i += 1
  }
}

export function findRelativeTsSpecifiers(source) {
  const found = []
  scanRelativeTsSpecifiers(source, (_start, _end, spec) => { found.push(spec) })
  return found
}

const DISPOSABLE_REF = '/// <reference lib="esnext.disposable" />'

export function ensureDisposableLibRef(source) {
  if ((source.includes('Disposable') || source.includes('Symbol.dispose') || source.includes('Symbol.asyncDispose')) && !source.includes(DISPOSABLE_REF)) {
    return DISPOSABLE_REF + '\n' + source
  }
  return source
}

export function rewriteDtsSpecifiers(source) {
  const chunks = []
  let copyFrom = 0
  scanRelativeTsSpecifiers(source, (start, end, spec) => {
    chunks.push(source.slice(copyFrom, start), spec.slice(0, spec.length - 3) + '.js')
    copyFrom = end
  })
  const rewritten = chunks.length === 0 ? source : chunks.concat(source.slice(copyFrom)).join('')
  return ensureDisposableLibRef(rewritten)
}

function walkDtsFiles(dir, out) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) walkDtsFiles(full, out)
    else if (entry.isFile() && entry.name.endsWith('.d.ts')) out.push(full)
  }
}

const isMain = process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)
if (isMain) {
  const distDir = process.argv[2] !== undefined ? resolve(process.cwd(), process.argv[2]) : fileURLToPath(new URL('../dist/src', import.meta.url))
  const dtsFiles = []
  walkDtsFiles(distDir, dtsFiles)
  for (const file of dtsFiles) {
    const before = readFileSync(file, 'utf8')
    const after = rewriteDtsSpecifiers(before)
    if (after !== before) writeFileSync(file, after, 'utf8')
  }
}
