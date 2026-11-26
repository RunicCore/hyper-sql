// The SQL that a form sends (spec #dynamic, "Parameter numbers"), from the pieces that the mapper reads out of a statement
// (mapper/sqltext.ts `sqlPieces`). `renderSql` turns the pieces into the text of one form and the names of its parameters,
// in the order of their numbers: dense, ?1.. for SQLite and $1.. for Postgres, so a part that is off leaves no gap. The pull
// prepares the forms with it and a generated function sends them with it, so the two cannot differ. Pure.

// A part holds leaves only: a part inside a part is a Problem (parts.ts, 'nested'), so the type is not recursive (the HyperTS build refuses a recursive type).
export type Leaf =
  | { readonly kind: 'sql'; readonly text: string }
  | { readonly kind: 'param'; readonly name: string }
  | { readonly kind: 'sort'; readonly name: string; readonly choices: readonly { readonly name: string; readonly text: string }[] } // the first choice when none is named

export type Piece =
  | Leaf
  | { readonly kind: 'if'; readonly name: string; readonly pieces: readonly Leaf[] } // sent when the value is not undefined
  | { readonly kind: 'flag'; readonly name: string; readonly polarity: 'on' | 'off'; readonly pieces: readonly Leaf[] } // sent when the flag is true (on) or not (off)

// The bits of one form: what the caller passed. A sort that is not in `sorts` sends its first choice.
export interface Sent {
  readonly values: readonly string[] // each parameter of an /*if :p*/ part that is not undefined
  readonly flags: readonly string[] // each flag that is true
  readonly sorts: ReadonlyMap<string, string> // a sort name to the choice name
}

export interface Rendered {
  readonly text: string
  readonly params: readonly string[] // the parameter of ?1, ?2, .. in order
}

export type Placeholders = 'sqlite' | 'postgres'

// The core of both entry points: `at` is told where in the text each leaf starts (renderSql ignores it).
function renderWith(dialect: Placeholders, pieces: readonly Piece[], sent: Sent, at: (leaf: Leaf, start: number) => void): Rendered {
  const params: string[] = []
  let text = ''
  const walk = (list: readonly Piece[]): void => {
    for (const p of list) {
      switch (p.kind) {
        case 'sql': at(p, text.length); text += p.text; break
        case 'param': {
          at(p, text.length)
          if (!params.includes(p.name)) params.push(p.name)
          text += (dialect === 'sqlite' ? '?' : '$') + String(params.indexOf(p.name) + 1)
          break
        }
        case 'if': if (sent.values.includes(p.name)) walk(p.pieces); break
        case 'flag': if (sent.flags.includes(p.name) === (p.polarity === 'on')) walk(p.pieces); break
        case 'sort': {
          const chosen = sent.sorts.get(p.name)
          const choice = p.choices.find((c) => c.name === chosen) ?? p.choices[0]
          at(p, text.length)
          if (choice !== undefined) text += ' ' + choice.text
          break
        }
      }
    }
  }
  walk(pieces)
  return { text, params }
}

export function renderSql(dialect: Placeholders, pieces: readonly Piece[], sent: Sent): Rendered {
  return renderWith(dialect, pieces, sent, () => {})
}

// The leaves of a rendered text and where each starts in it, in order: the pull maps a position of the database's error back to the file with them.
export interface LeafAt {
  readonly leaf: Leaf
  readonly start: number
}

export function renderTraced(dialect: Placeholders, pieces: readonly Piece[], sent: Sent): { readonly rendered: Rendered; readonly leaves: readonly LeafAt[] } {
  const leaves: LeafAt[] = []
  const rendered = renderWith(dialect, pieces, sent, (leaf, start) => { leaves.push({ leaf, start }) })
  return { rendered, leaves }
}

// What a call decides for a statement with marks: each `if` and each flag once, by name, in the order of its first piece; and each sort with the names of its choices.
export interface Switch {
  readonly kind: 'if' | 'flag'
  readonly name: string
}

export function switchesOf(pieces: readonly Piece[]): readonly Switch[] {
  const out: Switch[] = []
  for (const p of pieces) if ((p.kind === 'if' || p.kind === 'flag') && !out.some((s) => s.name === p.name)) out.push({ kind: p.kind, name: p.name })
  return out
}

export interface SortOf {
  readonly name: string
  readonly choices: readonly string[]
}

export function sortsOf(pieces: readonly Piece[]): readonly SortOf[] {
  const out: SortOf[] = []
  for (const p of pieces) if (p.kind === 'sort') out.push({ name: p.name, choices: p.choices.map((c) => c.name) })
  return out
}
