// Freshness: the hash of a statement (or of schema.sql) that the lock stores. It covers the SQL with `--` annotations and plain
// comments removed and each run of white space made one space. The dynamic marks stay in it, because the choices in a
// mark are SQL that only the pull checks. So an edit of an annotation or a new line keeps the hash, and a changed sort choice
// does not. Pure: the SHA-256 comes from the host.
import { sha256Hex } from '../digest.ts'
import type { MapperHost } from '../host.ts'
import type { Token } from './lexer.ts'
import { firstLine } from './place.ts'
import type { Finding } from './place.ts'
import { STALE_MESSAGE } from './problems.ts'

const HASH_HEX = 16 // 64 bits: a statement is stale when its text changed, not under attack

// The text that the hash covers. A comment is a gap, as it is for the database.
export function normalizedSql(tokens: readonly Token[]): string {
  let out = ''
  let gap = false
  let end = 0
  for (const t of tokens) {
    if (t.kind === 'lineComment' || t.kind === 'blockComment') {
      gap = true
    } else {
      if ((gap || t.start > end) && out !== '') out += ' '
      out += t.text
      gap = false
    }
    end = t.start + t.text.length
  }
  return out
}

export function sqlHash(host: Pick<MapperHost, 'sha256'>, tokens: readonly Token[]): string {
  return sha256Hex(host, normalizedSql(tokens)).slice(0, HASH_HEX)
}

// The one stale error of a file, over its line 1, when the hash that the lock holds is not the hash of the text now.
export function staleFinding(content: string, locked: string | undefined, current: string): Finding | undefined {
  return locked === current ? undefined : { at: firstLine(content), message: STALE_MESSAGE }
}
