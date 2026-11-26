// The SQL that the run time sends for a statement (spec #dynamic). `sqlPieces` reads a statement's tokens once into pieces:
// plain SQL, a parameter, a part that a value or a flag turns on, and a sort with its choices. The run time turns the pieces
// into the text of one form (src/runtime/render.ts). Pure.
import type { Dialect } from './dialect.ts'
import type { Token } from './lexer.ts'
import { markOf } from './parts.ts'
import { readChoices } from './sort.ts'
import type { Leaf, Piece } from '../runtime/render.ts'

// An open /*if*/, /*on*/ or /*off*/ part and the pieces that it holds so far.
interface Open {
  readonly kind: 'if' | 'on' | 'off'
  readonly name: string
  readonly pieces: Leaf[]
}

// Where a leaf's text came from in the file: from `at` (an offset in the leaf's text) on, the text is that of the token that starts at `source`.
export interface Origin {
  readonly at: number
  readonly source: number
}

export interface TracedPieces {
  readonly pieces: readonly Piece[]
  readonly origins: ReadonlyMap<Leaf, readonly Origin[]> // a sql leaf has one for each token; a parameter and a sort have one, at 0
}

export function sqlPieces(dialect: Dialect, tokens: readonly Token[]): readonly Piece[] {
  return sqlPiecesTraced(dialect, tokens).pieces
}

export function sqlPiecesTraced(dialect: Dialect, tokens: readonly Token[]): TracedPieces {
  const origins = new Map<Leaf, readonly Origin[]>()
  const top: Piece[] = []
  let open: Open | undefined
  let skipping = false // the text between /*sort*/ and its /*end*/ is the first choice, which the sort piece holds
  let gap = false
  let started = false
  let end = 0
  let buf = ''
  let segments: Origin[] = []
  const into = (leaf: Leaf): void => { if (open === undefined) top.push(leaf); else open.pieces.push(leaf) }
  const flush = (): void => {
    if (buf !== '') {
      const leaf: Leaf = { kind: 'sql', text: buf }
      origins.set(leaf, segments)
      into(leaf)
    }
    buf = ''
    segments = []
  }
  for (const t of tokens) {
    if (t.kind === 'mark') {
      const mark = markOf(t.text)
      flush()
      gap = true
      if (mark.kind === 'end') {
        skipping = false
        if (open !== undefined) {
          top.push(open.kind === 'if' ? { kind: 'if', name: open.name, pieces: open.pieces } : { kind: 'flag', name: open.name, polarity: open.kind, pieces: open.pieces })
          open = undefined
        }
      } else if (mark.kind === 'sort') {
        const sort: Leaf = { kind: 'sort', name: mark.name, choices: (readChoices(dialect, mark.choices) ?? []).map((c) => ({ name: c.name, text: c.text })) }
        origins.set(sort, [{ at: 0, source: t.start }])
        top.push(sort)
        skipping = true
      } else if (mark.kind !== 'bad') {
        open = { kind: mark.kind, name: mark.name, pieces: [] }
      }
      continue
    }
    if (t.kind === 'lineComment' || t.kind === 'blockComment') {
      gap = true
      continue
    }
    if (skipping) continue
    if (started && (gap || t.start > end)) buf += ' '
    gap = false
    started = true
    end = t.start + t.text.length
    if (t.kind === 'param') {
      flush()
      const param: Leaf = { kind: 'param', name: t.text.slice(1) }
      origins.set(param, [{ at: 0, source: t.start }])
      into(param)
    } else {
      segments.push({ at: buf.length, source: t.start })
      buf += t.text
    }
  }
  flush()
  return { pieces: top, origins }
}
