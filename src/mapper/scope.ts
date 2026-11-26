// The alias-scope resolver (spec #rules). Each FROM item of a query is a scope entry: its alias and its columns with
// their nullability. The join tree decides nullability: the null side of an outer join makes every entry of that side
// nullable. A name resolves when exactly one entry has it. Pure.
import { assertNever } from '../never.ts'
import type { LockOrigin, LockTable } from './lock.ts'
import type { Finding } from './place.ts'
import { typingMessage } from './problems.ts'
import type { AnnotateWhy } from './problems.ts'
import type { FromTree, Query } from './shape.ts'
import { sqliteKind, tsOfSqliteKind } from './typemap.ts'

// Where the TS type of a value comes from: a table column (written S.Table['column'], so DDL annotations flow through) or a
// base type that a rule gives (number, bigint, string, ..).
export type Base =
  | { readonly kind: 'column'; readonly table: string; readonly column: string }
  // `db` is the database type that the TS type stands for, when one does: it tells which conversions an annotation may declare (typemap.ts).
  | { readonly kind: 'ts'; readonly text: string; readonly db: string | undefined }

export function sameBase(a: Base | undefined, b: Base | undefined): boolean {
  if (a === undefined || b === undefined) return a === b
  return a.kind === 'column' ? b.kind === 'column' && a.table === b.table && a.column === b.column : b.kind === 'ts' && a.text === b.text && a.db === b.db
}

// A column of a scope entry. `base` is undefined when no rule gave a type: the lock decides it (Postgres) or the user does.
// `origin` is set when the database names another origin for a query that reads this column than the column's own table and name: a
// SQLite view column that reads a table column, and a column of json_each (spec #p3). Undefined for every other column.
export interface Col {
  readonly name: string
  readonly nullable: boolean
  readonly base: Base | undefined
  readonly origin?: LockOrigin
}

export interface KnownEntry { readonly kind: 'known'; readonly alias: string; readonly cols: readonly Col[] }
// An entry whose columns the mapper cannot list: a column taken from it is annotate. `call` is the folded name of the table function.
export interface OpaqueEntry { readonly kind: 'opaque'; readonly alias: string; readonly why: AnnotateWhy; readonly call: string | undefined }
export type Entry = KnownEntry | OpaqueEntry

export type Scope = readonly Entry[]

export interface ScopeBuild {
  readonly scope: Scope
  readonly findings: readonly Finding[]
}

// Where the FROM items of a query take their columns from: the lock's tables, the CTEs in scope (by folded name), and
// the typing of a subquery (a callback, so that this module does not depend on the typing of whole queries).
export interface Sources {
  readonly tables: readonly LockTable[]
  readonly ctes: ReadonlyMap<string, readonly Col[]>
  readonly derived: (query: Query) => readonly Col[]
}

export type Resolved =
  | { readonly kind: 'found'; readonly col: Col }
  | { readonly kind: 'ambiguous' }
  | { readonly kind: 'annotate'; readonly why: AnnotateWhy }

// SQL names have no case in either dialect for the unquoted form; two columns that differ only in case are not told apart.
export function fold(name: string): string {
  return name.toLowerCase()
}

function nulled(entries: readonly Entry[]): readonly Entry[] {
  return entries.map((e): Entry => (e.kind === 'opaque' ? e : { ...e, cols: e.cols.map((c) => ({ ...c, nullable: true })) }))
}

// t(a, b) renames the first columns in order.
export function renamed(cols: readonly Col[], names: readonly string[] | undefined): readonly Col[] {
  return cols.map((c, i) => ({ ...c, name: names?.[i] ?? c.name }))
}

function tableEntry(sources: Sources, t: Extract<FromTree, { kind: 'table' }>): Entry {
  const alias = fold(t.alias ?? t.name)
  const cte = t.schema === undefined ? sources.ctes.get(fold(t.name)) : undefined
  if (cte !== undefined) return { kind: 'known', alias, cols: renamed(cte, t.columns) }
  const table = sources.tables.find((x) => fold(x.name) === fold(t.name))
  if (table === undefined) return { kind: 'opaque', alias, why: { kind: 'table', name: t.name }, call: undefined }
  const cols = table.columns.map((c): Col => {
    const base: Base = { kind: 'column', table: table.name, column: c.name }
    return c.origin === undefined ? { name: c.name, nullable: !c.notNull, base } : { name: c.name, nullable: !c.notNull, base, origin: c.origin }
  })
  return { kind: 'known', alias, cols: renamed(cols, t.columns) }
}

// The scope entries of a FROM tree, in order, with the nullability of the join tree applied; the findings are the
// NATURAL and USING joins, which are refused.
export function scopeOf(tree: FromTree | undefined, sources: Sources): ScopeBuild {
  const findings: Finding[] = []
  const walk = (t: FromTree): readonly Entry[] => {
    switch (t.kind) {
      case 'table': return [tableEntry(sources, t)]
      case 'subquery': {
        const alias = fold(t.alias ?? '')
        // A LATERAL subquery reads the other FROM items, so its columns are not typed here (a Postgres statement takes them from the lock).
        if (t.lateral !== undefined) return [{ kind: 'opaque', alias, why: { kind: 'call' }, call: undefined }]
        return [{ kind: 'known', alias, cols: renamed(sources.derived(t.query), t.columns) }]
      }
      case 'call': {
        const [name, open] = t.tokens
        const call = name?.kind === 'word' && open?.kind === 'open' ? fold(name.text) : undefined
        return [{ kind: 'opaque', alias: fold(t.alias ?? name?.text ?? ''), why: { kind: 'call' }, call }]
      }
      case 'join': {
        if (t.natural !== undefined) findings.push({ at: t.natural, message: typingMessage({ kind: 'natural' }) })
        if (t.using !== undefined) findings.push({ at: t.using, message: typingMessage({ kind: 'using' }) })
        const left = walk(t.left)
        const right = walk(t.right)
        switch (t.type) {
          case 'inner': case 'cross': case 'comma': return [...left, ...right]
          case 'left': return [...left, ...nulled(right)]
          case 'right': return [...nulled(left), ...right]
          case 'full': return [...nulled(left), ...nulled(right)]
          default: return assertNever(t.type)
        }
      }
      default: return assertNever(t)
    }
  }
  return { scope: tree === undefined ? [] : walk(tree), findings }
}

// A column [qualifier.]name. A qualified name looks only at the entry with that alias; a bare name resolves when exactly
// one entry has it, and when none does, a column of an opaque entry may be the one.
export function resolve(scope: Scope, qualifier: string | undefined, name: string): Resolved {
  const hits: Col[] = []
  let opaque: OpaqueEntry | undefined
  for (const e of scope) {
    if (qualifier !== undefined && e.alias !== fold(qualifier)) continue
    if (e.kind === 'opaque') {
      opaque ??= e
      continue
    }
    const col = e.cols.find((c) => fold(c.name) === fold(name))
    if (col !== undefined) hits.push(col)
  }
  const [first, second] = hits
  if (second !== undefined) return { kind: 'ambiguous' }
  if (first !== undefined) return { kind: 'found', col: first }
  return { kind: 'annotate', why: opaque === undefined ? { kind: 'unresolved', name } : opaque.why }
}

// The columns that SQLite fixes for json_each and json_tree (spec #p3): the type of each, and whether it can be NULL. The origin that
// SQLite reports for a column of either is the function's name and the column's own (probed), so a query over them matches it.
const JSON_COLUMNS: readonly (readonly [name: string, type: string, nullable: boolean])[] = [
  ['key', 'ANY', true], ['value', 'ANY', true], ['type', 'TEXT', false], ['atom', 'ANY', true],
  ['id', 'INTEGER', false], ['parent', 'INTEGER', true], ['fullkey', 'TEXT', false], ['path', 'TEXT', false],
]

// The entry as a SQLite query sees it: json_each and json_tree are a known entry of their fixed columns; any other table function stays opaque.
export function closedEntry(e: Entry): Entry {
  if (e.kind === 'known' || (e.call !== 'json_each' && e.call !== 'json_tree')) return e
  const table = e.call
  const cols = JSON_COLUMNS.map(([name, type, nullable]): Col => ({
    name,
    nullable,
    base: { kind: 'ts', text: tsOfSqliteKind(sqliteKind(type)), db: type },
    origin: { table, column: name },
  }))
  return { kind: 'known', alias: e.alias, cols }
}
