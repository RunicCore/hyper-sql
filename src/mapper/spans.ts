// The virtual module and its spans (spec #mapper, "Rules for spans"). One builder writes the text and its spans together,
// so the two cannot drift: a verbatim span copies its text from the source file (TS18073 cannot happen), and any text
// that differs from the source is an atom span. Positions are UTF-16 units. Pure.
import type { Dialect } from './dialect.ts'
import type { Finding, Place } from './place.ts'

// [virtual start, virtual length, original start, original length, kind]; kind 0 verbatim, 1 atom.
export type Span = readonly [number, number, number, number, 0 | 1]
const VERBATIM = 0
const ATOM = 1

// The same spans for a text that starts after `by` more units (an emitted module has a header line before the mapper's text).
export function shiftSpans(spans: readonly Span[], by: number): readonly Span[] {
  return spans.map((s): Span => [s[0] + by, s[1], s[2], s[3], s[4]])
}

// Where an error that TypeScript finds at `start` in the virtual text sits in the source (spec #mapper, "Rules for spans", as the TypeScript 7.1 content mapper places it): inside a
// verbatim span, at the same text; inside an atom, over the whole atom; in text with no span (raw), at the end of the span before it, or at the start of the file when none is before.
// The spans are in virtual order, as VirtualModule.output gives them.
export function originalPlace(spans: readonly Span[], start: number, length: number): Place {
  let before: Place = { start: 0, length: 0 }
  for (const [vStart, vLength, oStart, oLength, kind] of spans) {
    if (start < vStart) break
    if (start < vStart + vLength) return kind === ATOM ? { start: oStart, length: oLength } : { start: oStart + start - vStart, length: Math.min(length, vStart + vLength - start) }
    before = { start: oStart + oLength, length: 0 }
  }
  return before
}

export interface MappedOutput {
  readonly text: string
  readonly extension: '.ts'
  readonly mappings: readonly Span[]
}

// A run of virtual text with the spans inside it.
class Run {
  text = ''
  readonly spans: Span[] = []
  private readonly source: string

  constructor(source: string) {
    this.source = source
  }

  // Text with no source: it maps to nothing, so a tsc error that starts in it moves to the end of the span before it.
  raw(text: string): void {
    this.text += text
  }

  // The text of `at` in the source, copied: go-to-definition, hover and rename work on it.
  verbatim(at: Place): void {
    this.spans.push([this.text.length, at.length, at.start, at.length, VERBATIM])
    this.text += this.source.slice(at.start, at.start + at.length)
  }

  // Text that stands for the whole of `at`: an error inside it shows at `at`.
  atom(text: string, at: Place): void {
    this.spans.push([this.text.length, text.length, at.start, at.length, ATOM])
    this.text += text
  }

  // A name that the source writes as `at`: verbatim when it is written as it is here, else an atom.
  name(text: string, at: Place): void {
    if (this.source.slice(at.start, at.start + at.length) === text) this.verbatim(at)
    else this.atom(text, at)
  }
}

// The check types that a module may import from '@exprtlabs/hyper-sql/check'.
export type CheckType = 'Checked' | 'Fits' | 'Guards' | 'PgDb' | 'Problem' | 'Proves' | 'QueryOptions' | 'SqlDb' | 'SqlValue' | 'Takes'

// A virtual module: an import section and a body. The imports of the check types and of the schema module are written
// only when the body used them, so that a module never holds an unused import (a project may set noUnusedLocals).
export class VirtualModule {
  readonly head: Run
  readonly body: Run
  private readonly used: CheckType[] = []
  private readonly runtime = new Set<string>() // the names that the body takes from the run time (reads.ts RUNTIME_NAMES)
  private readonly schema: string | undefined // the import path of schema.sql.ts, for a module that reads it
  private schemaUsed = false
  private guardCount = 0
  private proofCount = 0
  private readonly checks = new Map<string, { readonly name: string; readonly from: string; readonly local: string }>() // a check function and its module, to its import
  private readonly shapes = new Map<string, { readonly type: string; readonly test: string; readonly local: string }>() // the check functions that the module writes, by their text

  constructor(source: string, schema: string | undefined) {
    this.head = new Run(source)
    this.body = new Run(source)
    this.schema = schema
  }

  private use(type: CheckType): void {
    if (!this.used.includes(type)) this.used.push(type)
  }

  // `Fits<declared, solved>`: the annotation's type text is verbatim, so tsc's error shows at the annotation.
  fits(declared: Place, solved: string): void {
    this.use('Fits')
    this.body.raw('Fits<')
    this.body.verbatim(declared)
    this.body.raw(', ' + solved + '>')
  }

  // `Guards<typeof check, declared>`: both texts are verbatim, so tsc's error shows at the annotation.
  guards(check: Place, declared: Place): void {
    this.use('Guards')
    this.body.raw('export type _guard' + String(this.guardCount++) + ' = Guards<typeof ')
    this.body.verbatim(check)
    this.body.raw(', ')
    this.body.verbatim(declared)
    this.body.raw('>\n')
  }

  // `export type _proofN = Problem<Proves<value, own, "message">>` (`Takes` for a bind), an atom over `at`: tsc decides whether the type `value` is
  // allowed over `own` (check.ts).
  proof(check: 'Proves' | 'Takes', value: string, own: string, message: string, at: Place): void {
    this.use(check)
    this.use('Problem')
    this.body.atom('export type _proof' + String(this.proofCount++) + ' = Problem<' + check + '<' + value + ', ' + own + ', ' + JSON.stringify(message) + '>>', at)
    this.body.raw('\n')
  }

  // The type of what the check function `local` (a name that useCheck gave) proves: `Checked<typeof local>`.
  checkedType(local: string): string {
    this.use('Checked')
    return 'Checked<typeof ' + local + '>'
  }

  // Call before writing `S.` into the body: it is the namespace of the schema module.
  useSchema(): void {
    this.schemaUsed = true
  }

  // Call before writing the run-time function `name` into the body: the module imports it from the package.
  useRuntime(name: string): void {
    this.runtime.add(name)
  }

  // Call before writing the check function `name` (of the module `from`, a quoted path) into the body: its local name. The name starts with `sql_`, which no export name may.
  useCheck(name: string, from: string): string {
    const key = name + ' ' + from
    const kept = this.checks.get(key)
    if (kept !== undefined) return kept.local
    const local = 'sql_check' + String(this.checks.size)
    this.checks.set(key, { name, from, local })
    return local
  }

  // Call before writing a check function that the mapper writes (json-shape.ts): `test` is an expression over `v` that tells whether it is a `type`. The module declares the function once for each
  // text, and this gives its local name. The name starts with `sql_`, which no export name may.
  shape(type: string, test: string): string {
    const key = type + '\n' + test
    const kept = this.shapes.get(key)
    if (kept !== undefined) return kept.local
    const local = 'sql_shape' + String(this.shapes.size)
    this.shapes.set(key, { type, test, local })
    return local
  }

  // The handle type of the dialect (check.ts: SqlDb, or PgDb whose calls are asynchronous): call before writing it into the body, and write the name that it gives.
  useDb(dialect: Dialect): 'SqlDb' | 'PgDb' {
    const type = dialect === 'postgres' ? 'PgDb' : 'SqlDb'
    this.use(type)
    return type
  }

  // Call before writing `SqlValue` into the body: it is the type of a bound value (check.ts).
  useSqlValue(): void {
    this.use('SqlValue')
  }

  // Call before writing `QueryOptions` into the body: per-call query options (check.ts).
  useQueryOptions(): void {
    this.use('QueryOptions')
  }

  // A Problem at `at`: one exported type alias, `export type _problemN = Problem<"message">` (exported, so that noUnusedLocals adds no second error), whose whole text is an atom.
  problem(message: string, at: Place, n: number): void {
    this.use('Problem')
    this.body.atom('export type _problem' + String(n) + ' = Problem<' + JSON.stringify(message) + '>', at)
    this.body.raw('\n')
  }

  output(): MappedOutput {
    const schema = this.schemaUsed && this.schema !== undefined ? 'import type * as S from ' + this.schema + '\n' : ''
    const values = this.runtime.size === 0 ? '' : 'import { ' + [...this.runtime].sort().join(', ') + " } from '@exprtlabs/hyper-sql'\n"
    const checks = [...this.checks.values()].map((c) => 'import { ' + c.name + ' as ' + c.local + ' } from ' + c.from + '\n').join('')
    const check = schema + values + checks + (this.used.length === 0 ? '' : 'import type { ' + [...this.used].sort().join(', ') + " } from '@exprtlabs/hyper-sql/check'\n")
    const head = check + this.head.text
    const shift = head.length
    const shapes = [...this.shapes.values()].map((c) => 'function ' + c.local + '(v: unknown): v is ' + c.type + ' {\n  return ' + c.test + '\n}\n').join('')
    return { text: head + this.body.text + shapes + 'export {}\n', extension: '.ts', mappings: [...shiftSpans(this.head.spans, check.length), ...shiftSpans(this.body.spans, shift)] }
  }
}

// A module that holds only Problems: one atom span for each finding, over the finding's place in the file.
export function problemModule(source: string, findings: readonly Finding[]): MappedOutput {
  const m = new VirtualModule(source, undefined)
  findings.forEach((f, i) => m.problem(f.message, f.at, i))
  return m.output()
}
