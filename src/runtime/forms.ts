// The forms of a statement with marks (spec #dynamic, "Run time"). A generated function tells which parts a call turns on
// (one bit for each /*if*/ and flag, in the order that `switchesOf` gives) and which choice it takes of each sort; the form
// then comes from `renderSql`, once for each combination used. The adapter keeps one prepared statement for each text.
import { paramError } from './convert.ts'
import { renderSql, sortsOf, switchesOf } from './render.ts'
import type { Piece, Placeholders, SortOf, Switch } from './render.ts'
import type { Query } from './types.ts'

// One form: the statement to send and the names of its parameters, in the order of their numbers.
export interface Form {
  readonly query: Query
  readonly params: readonly string[]
}

export class Forms {
  private readonly name: string
  private readonly dialect: Placeholders
  private readonly pieces: readonly Piece[]
  private readonly writes: boolean
  private readonly readBigInts: boolean | undefined
  private readonly switches: readonly Switch[]
  private readonly sorts: readonly SortOf[]
  private readonly made = new Map<string, Form>()

  constructor(name: string, dialect: Placeholders, pieces: readonly Piece[], writes = false, readBigInts?: boolean) {
    this.name = name
    this.dialect = dialect
    this.pieces = pieces
    this.writes = writes
    this.readBigInts = readBigInts
    this.switches = switchesOf(pieces)
    this.sorts = sortsOf(pieces)
  }

  // `on[i]` is the bit of `switches[i]`; `picks[i]` is the choice of `sorts[i]`, undefined for the first.
  form(on: readonly boolean[], picks: readonly (string | undefined)[]): Form {
    let key = ''
    for (const bit of on) key += bit ? '1' : '0'
    const values: string[] = []
    const flags: string[] = []
    this.switches.forEach((s, i) => {
      if (on[i] !== true) return
      if (s.kind === 'if') values.push(s.name)
      else flags.push(s.name)
    })
    const sorts = new Map<string, string>()
    this.sorts.forEach((s, i) => {
      const pick = picks[i]
      key += '|' + (pick ?? '') // every sort position is in the key, so a pick of the second sort cannot share the form of a pick of the first
      if (pick === undefined) return
      if (!s.choices.includes(pick)) throw paramError(this.name, s.name, 'one of ' + s.choices.join(', '))
      sorts.set(s.name, pick)
    })
    const kept = this.made.get(key)
    if (kept !== undefined) return kept
    const rendered = renderSql(this.dialect, this.pieces, { values, flags, sorts })
    const query: Query = this.readBigInts === undefined
      ? { name: this.name, text: rendered.text, writes: this.writes }
      : { name: this.name, text: rendered.text, writes: this.writes, readBigInts: this.readBigInts }
    const form: Form = { query, params: rendered.params }
    this.made.set(key, form)
    return form
  }
}

export function defineForms(name: string, dialect: Placeholders, pieces: readonly Piece[], writes = false, readBigInts?: boolean): Forms {
  return new Forms(name, dialect, pieces, writes, readBigInts)
}
