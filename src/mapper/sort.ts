// The choices of a /*sort :p a = x | b = y*/ mark (spec #dynamic): each is a name and the SQL of an ORDER BY list. They
// are split at a | outside brackets and strings that is not part of ||; the lexer gives strings and brackets, and reads
// || as one token. Pure.
import type { Dialect } from './dialect.ts'
import { codeTokens, lex } from './lexer.ts'
import type { Token } from './lexer.ts'

export interface Choice {
  readonly name: string
  readonly sql: readonly string[] // the text of each token of the choice's SQL, so that white space and comments do not count
  readonly text: string // the SQL as written
}

// The choices in `text` (what follows :p in the mark), or undefined when it is not name = SQL, name = SQL, ...
export function readChoices(dialect: Dialect, text: string): readonly Choice[] | undefined {
  const lexed = lex(text, dialect)
  if (lexed.kind === 'unclosed') return undefined
  const segments: Token[][] = []
  let current: Token[] = []
  let depth = 0
  for (const t of codeTokens(lexed.tokens)) {
    if (t.kind === 'open') depth++
    else if (t.kind === 'close') depth--
    if (depth < 0) return undefined // a choice that closes a bracket it did not open
    if (depth === 0 && t.kind === 'punct' && t.text === '|') {
      segments.push(current)
      current = []
    } else {
      current.push(t)
    }
  }
  if (depth !== 0) return undefined // a bracket that is never closed
  segments.push(current)
  const choices: Choice[] = []
  for (const segment of segments) {
    const name = segment[0]
    const equals = segment[1]
    const sql = segment.slice(2)
    if (name === undefined || name.kind !== 'word' || equals === undefined || equals.kind !== 'punct' || equals.text !== '=' || sql.length === 0) return undefined
    const [head] = sql
    const last = sql[sql.length - 1]
    if (head === undefined || last === undefined) return undefined
    choices.push({ name: name.text, sql: sql.map((t) => t.text), text: text.slice(head.start, last.start + last.text.length) })
  }
  return choices
}
