// The lexer: SQL text to tokens, for both dialects. It reads every form that can hide a keyword or a parameter (quoted
// names, strings, comments, brackets), so the later parts of the mapper can scan tokens by bracket depth and never
// look inside text. White space makes no token. Pure.
import type { Dialect } from './dialect.ts'
import type { Place } from './place.ts'
import type { UnclosedKind } from './problems.ts'

export type TokenKind =
  | 'word' // a keyword or a bare name
  | 'quoted' // "x", and for SQLite [x] and `x`
  | 'string' // '..', and for Postgres E'..' and $tag$..$tag$
  | 'lineComment' // -- to the end of the line
  | 'blockComment' // /* .. */ (nested in Postgres)
  | 'mark' // a block comment of the dynamic SQL forms: /*if :p*/ /*on :f*/ /*off :f*/ /*sort :p ..*/ /*end*/
  | 'number'
  | 'open' // ( and, for Postgres, [
  | 'close' // ) and, for Postgres, ]
  | 'param' // :name
  | 'punct' // anything else; :: <> <= >= != || -> ->> are one token each

export interface Token {
  readonly kind: TokenKind
  readonly text: string
  readonly start: number // UTF-16 units into the lexed text
}

export type LexResult =
  | { readonly kind: 'ok'; readonly tokens: readonly Token[] }
  // The text ends inside a form: `at` is its opening, `closer` is what would close it.
  | { readonly kind: 'unclosed'; readonly what: UnclosedKind; readonly closer: string; readonly at: Place }

const OPERATORS = ['->>', '->', '::', '<>', '<=', '>=', '!=', '||']
const MARK = /^\/\*\s*(?:(?:if|on|off|sort)\s+:|end\s*\*\/)/

// Character classes by code unit. A name may hold any non-ASCII character.
function isDigit(c: number): boolean {
  return c >= 48 && c <= 57
}
function isNameStart(c: number): boolean {
  return c === 95 || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c > 127
}
function isNamePart(c: number): boolean {
  return isNameStart(c) || isDigit(c)
}
function isSpace(c: number): boolean {
  return c <= 32
}

// How a delimited form writes its closer inside itself.
type Escape = 'doubled' | 'backslash' | 'none'

// The end (after the closer) of the form whose body starts at `from`, or -1 when the text ends first.
function scanDelimited(sql: string, from: number, closer: string, escape: Escape): number {
  for (let i = from; i < sql.length; i++) {
    const c = sql.charAt(i)
    if (escape === 'backslash' && c === '\\') { i++; continue }
    if (c !== closer) continue
    if (escape !== 'none' && sql.charAt(i + 1) === closer) { i++; continue }
    return i + 1
  }
  return -1
}

// The end of the block comment that starts at `from`, or -1. Postgres counts nested comments.
function scanBlockComment(sql: string, from: number, nested: boolean): number {
  let depth = 1
  let i = from + 2
  while (i < sql.length) {
    if (sql.startsWith('*/', i)) {
      depth--
      i += 2
      if (depth === 0) return i
    } else if (nested && sql.startsWith('/*', i)) {
      depth++
      i += 2
    } else {
      i++
    }
  }
  return -1
}

// The end of a number that starts at `from`: 12, 1.5, .5, 1e-3, 0x1F.
function scanNumber(sql: string, from: number): number {
  let i = from
  if (sql.charAt(i) === '0' && (sql.charAt(i + 1) === 'x' || sql.charAt(i + 1) === 'X')) {
    i += 2
    while (isNamePart(sql.charCodeAt(i))) i++
    return i
  }
  while (isDigit(sql.charCodeAt(i)) || sql.charAt(i) === '_') i++
  if (sql.charAt(i) === '.') {
    i++
    while (isDigit(sql.charCodeAt(i))) i++
  }
  const e = sql.charAt(i)
  if (e === 'e' || e === 'E') {
    const sign = sql.charAt(i + 1)
    const digit = sign === '+' || sign === '-' ? i + 2 : i + 1
    if (isDigit(sql.charCodeAt(digit))) {
      i = digit
      while (isDigit(sql.charCodeAt(i))) i++
    }
  }
  return i
}

// The opener of a Postgres dollar-quoted string at `from` ($$ or $tag$), or undefined when the $ is something else ($1).
function dollarOpener(sql: string, from: number): string | undefined {
  let i = from + 1
  if (isNameStart(sql.charCodeAt(i))) while (isNamePart(sql.charCodeAt(i))) i++
  return sql.charAt(i) === '$' ? sql.slice(from, i + 1) : undefined
}

export function lex(sql: string, dialect: Dialect): LexResult {
  const postgres = dialect === 'postgres'
  const tokens: Token[] = []
  const squares: boolean[] = [] // open [ of Postgres, each true for ARRAY[: a : inside the others is a slice, not a parameter
  let i = 0
  while (i < sql.length) {
    const code = sql.charCodeAt(i)
    if (isSpace(code)) { i++; continue }
    const c = sql.charAt(i)
    const next = sql.charAt(i + 1)
    const dollar = postgres && c === '$' ? dollarOpener(sql, i) : undefined
    let kind: TokenKind
    let end: number
    let unclosed: { readonly what: UnclosedKind; readonly closer: string; readonly length: number } | undefined
    if (c === '-' && next === '-') {
      kind = 'lineComment'
      end = i + 2
      while (end < sql.length && sql.charAt(end) !== '\n' && sql.charAt(end) !== '\r') end++
    } else if (c === '/' && next === '*') {
      end = scanBlockComment(sql, i, postgres)
      kind = end >= 0 && MARK.test(sql.slice(i, end)) ? 'mark' : 'blockComment'
      if (end < 0) unclosed = { what: 'comment', closer: '*/', length: 2 }
    } else if (c === "'" || (postgres && (c === 'E' || c === 'e') && next === "'")) {
      const escaped = c !== "'"
      const body = escaped ? i + 2 : i + 1
      kind = 'string'
      end = scanDelimited(sql, body, "'", escaped ? 'backslash' : 'doubled')
      if (end < 0) unclosed = { what: 'string', closer: "'", length: body - i }
    } else if (dollar !== undefined) {
      const close = sql.indexOf(dollar, i + dollar.length)
      kind = 'string'
      end = close < 0 ? -1 : close + dollar.length
      if (end < 0) unclosed = { what: 'string', closer: dollar, length: dollar.length }
    } else if (c === '"' || (!postgres && c === '`')) {
      kind = 'quoted'
      end = scanDelimited(sql, i + 1, c, 'doubled')
      if (end < 0) unclosed = { what: 'quoted name', closer: c, length: 1 }
    } else if (!postgres && c === '[') {
      kind = 'quoted'
      end = scanDelimited(sql, i + 1, ']', 'none')
      if (end < 0) unclosed = { what: 'quoted name', closer: ']', length: 1 }
    } else if (isNameStart(code)) {
      kind = 'word'
      end = i + 1
      while (isNamePart(sql.charCodeAt(end)) || sql.charAt(end) === '$') end++
    } else if (isDigit(code) || (c === '.' && isDigit(sql.charCodeAt(i + 1)))) {
      kind = 'number'
      end = scanNumber(sql, i)
    } else if (c === '(' || (postgres && c === '[')) {
      if (c === '[') {
        const before = tokens[tokens.length - 1]
        squares.push(before !== undefined && isKeyword(before, 'array'))
      }
      kind = 'open'
      end = i + 1
    } else if (c === ')' || (postgres && c === ']')) {
      if (c === ']') squares.pop()
      kind = 'close'
      end = i + 1
    } else if (c === ':' && next !== ':' && squares[squares.length - 1] !== false && isNameStart(sql.charCodeAt(i + 1))) {
      kind = 'param'
      end = i + 2
      while (isNamePart(sql.charCodeAt(end))) end++
    } else {
      kind = 'punct'
      end = i + 1
      for (const op of OPERATORS) {
        if (sql.startsWith(op, i)) { end = i + op.length; break }
      }
    }
    if (unclosed !== undefined) {
      return { kind: 'unclosed', what: unclosed.what, closer: unclosed.closer, at: { start: i, length: unclosed.length } }
    }
    tokens.push({ kind, text: sql.slice(i, end), start: i })
    i = end
  }
  return { kind: 'ok', tokens }
}

export function isComment(t: Token): boolean {
  return t.kind === 'lineComment' || t.kind === 'blockComment' || t.kind === 'mark'
}

// The tokens that are SQL: comments and marks left out.
export function codeTokens(tokens: readonly Token[]): readonly Token[] {
  return tokens.filter((t) => !isComment(t))
}

// Is t the keyword kw? kw is lower case; SQL keywords have no case.
export function isKeyword(t: Token, kw: string): boolean {
  return t.kind === 'word' && t.text.length === kw.length && t.text.toLowerCase() === kw
}

// The name that a word or a quoted name stands for: the quotes are gone and a doubled quote is one.
export function nameOf(t: Token): string {
  if (t.kind !== 'quoted') return t.text
  const inner = t.text.slice(1, -1)
  const quote = t.text.charAt(0)
  return quote === '[' ? inner : inner.split(quote + quote).join(quote)
}
