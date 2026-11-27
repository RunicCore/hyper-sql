// Parameter typing (spec #rules, "Parameters"). A parameter gets its type from the shape that it stands in: a comparison
// with a column, LIKE, an IN list, an array. The shapes are read from the tokens around it, with no expression grammar:
// `a.x * 2 = :p` is not a comparison with a column, because the column is not the whole operand. SQLite, which has no
// parameter types of its own, also reads LIMIT and OFFSET, BETWEEN, a LIKE pattern of literals joined by ||, CAST, a
// comparison with count(...) and a row value (a, b) op (:c, :d); each is a fixed run of tokens, and Postgres needs none. A
// parameter with no shape is the database type (Postgres) or needs an annotation (SQLite); a parameter whose uses give two types
// needs one. Pure.
import type { Dialect } from './dialect.ts'
import { isKeyword } from './lexer.ts'
import type { Token } from './lexer.ts'
import type { LockParam } from './lock.ts'
import type { Place } from './place.ts'
import type { Gate } from './parts.ts'
import type { AnnotateWhy } from './problems.ts'
import { closeOf, columnOf, isWordIn, split } from './items.ts'
import type { TsOf } from './items.ts'
import { resolve, sameBase } from './scope.ts'
import type { Base, Col, Scope } from './scope.ts'
import { sqliteKind, tsOfDbType, tsOfSqliteKind } from './typemap.ts'
import type { TypeMap } from './typemap.ts'

// How a list parameter is bound: one value, a Postgres array, or SQLite JSON text read by json_each.
export type ListForm = 'scalar' | 'array' | 'json'

export type Use =
  | { readonly kind: 'typed'; readonly base: Base; readonly nullable: boolean; readonly list: ListForm }
  | { readonly kind: 'gate' } // :p IS [NOT] NULL: the parameter may be null
  | { readonly kind: 'other' } // no accepted shape

export interface ParamUse {
  readonly name: string
  readonly at: Place
  readonly use: Use
}

export type ParamType =
  | { readonly kind: 'typed'; readonly base: Base; readonly nullable: boolean; readonly list: ListForm }
  | { readonly kind: 'annotate'; readonly why: AnnotateWhy }

export interface ParamOut {
  readonly name: string
  readonly at: Place // the first use
  readonly type: ParamType
  // The parameter of a /*if :p*/ part: it may be left out (undefined). In a filter it is never null: the part is off instead.
  readonly optional: boolean
}

export interface Found {
  readonly uses: readonly ParamUse[]
  // The inside of each bracketed subquery that holds a parameter no use has read yet: typed in its own scope.
  readonly nested: readonly (readonly Token[])[]
}

const COMPARISONS = ['=', '<>', '!=', '<', '<=', '>', '>=']
// The words that can stand before and after a whole operand of a comparison, where an arithmetic operator cannot.
const BEFORE_OPERAND = ['and', 'or', 'not', 'where', 'on', 'when', 'then', 'else', 'having', 'select', 'set']
const AFTER_OPERAND = ['and', 'or', 'then', 'else', 'end', 'escape', 'order', 'group', 'having', 'limit', 'offset', 'window', 'union', 'intersect', 'except', 'returning', 'on', 'where']
const STRING: Base = { kind: 'ts', text: 'string', db: undefined }
const NUMBER: Base = { kind: 'ts', text: tsOfSqliteKind('int'), db: undefined } // a SQLite integer count, as the integer columns are read

function kwAt(e: readonly Token[], i: number, word: string): boolean {
  const t = e[i]
  return t !== undefined && isKeyword(t, word)
}

function isPunct(t: Token | undefined, texts: readonly string[]): boolean {
  return t !== undefined && t.kind === 'punct' && texts.includes(t.text)
}

// Does a whole operand start at i: nothing, an open bracket, a comma or a clause word before it?
function operandStartsAt(e: readonly Token[], i: number): boolean {
  const before = e[i - 1]
  return before === undefined || before.kind === 'open' || before.text === ',' || isWordIn(before, BEFORE_OPERAND)
}

// Does a whole operand end at i (the last token of it)?
function operandEndsAt(e: readonly Token[], i: number): boolean {
  const after = e[i + 1]
  return after === undefined || after.kind === 'close' || after.text === ',' || after.text === ';' || isWordIn(after, AFTER_OPERAND)
}

interface ColName {
  readonly qualifier: string | undefined
  readonly name: string
}

interface Colref extends ColName {
  readonly start: number
  readonly end: number // the index of its last token
}

// A bare column that starts at `start`, or that ends at `end`.
function colrefFrom(e: readonly Token[], start: number): Colref | undefined {
  const end = e[start + 1]?.text === '.' ? start + 2 : start
  const c = columnOf(e.slice(start, end + 1))
  return c === undefined ? undefined : { start, end, ...c }
}

// A bare column that ends at `end` and is a whole operand: nothing but a clause word or bracket stands before it.
function colrefTo(e: readonly Token[], end: number): Colref | undefined {
  const c = colrefFrom(e, e[end - 1]?.text === '.' ? end - 2 : end)
  return c !== undefined && operandStartsAt(e, c.start) ? c : undefined
}

// The use of a parameter that stands for values of `base`. A column with no base type gives none.
function typedBy(base: Base | undefined, list: ListForm): Use {
  return base === undefined ? { kind: 'other' } : { kind: 'typed', base, nullable: false, list }
}

// The use of a parameter that is compared with the column: that column's base type.
function typedUse(scope: Scope, c: ColName, list: ListForm, base: Base | undefined): Use {
  const r = resolve(scope, c.qualifier, c.name)
  return typedBy(base ?? (r.kind === 'found' ? r.col.base : undefined), list)
}

// The use of a parameter that is the whole value for a column: its type, null when the column allows NULL.
export function assignedUse(col: Col | undefined): Use {
  return col?.base === undefined ? { kind: 'other' } : { kind: 'typed', base: col.base, nullable: col.nullable, list: 'scalar' }
}

// The use of a parameter that is the list of values for a column, bound as JSON text for json_each (the form of IN (SELECT value FROM json_each(:p))).
export function jsonListUse(col: Col | undefined): Use {
  return typedBy(col?.base, 'json')
}

// The index of the open bracket of the close bracket at `close`.
function openOf(e: readonly Token[], close: number): number | undefined {
  let depth = 0
  for (let k = close; k >= 0; k--) {
    const t = e[k]
    if (t?.kind === 'close') depth++
    else if (t?.kind === 'open' && --depth === 0) return k
  }
  return undefined
}

// Is e[end] the close bracket of a count(...) call that is a whole operand? Any count is an integer, so its argument is not read.
function countTo(e: readonly Token[], end: number): boolean {
  const open = e[end]?.kind === 'close' ? openOf(e, end) : undefined
  return open !== undefined && isWordIn(e[open - 1], ['count']) && operandStartsAt(e, open - 1)
}

// The index of the close bracket of a count(...) call that starts at `start`.
function countFrom(e: readonly Token[], start: number): number | undefined {
  if (!isWordIn(e[start], ['count']) || e[start + 1]?.kind !== 'open') return undefined
  const close = closeOf(e, start + 1)
  return e[close] === undefined ? undefined : close
}

// The run of string literals joined by || that the parameter at i belongs to (SQLite; Postgres types the parameter itself).
function patternRun(dialect: Dialect, e: readonly Token[], i: number): { readonly start: number; readonly end: number } {
  let start = i
  let end = i
  if (dialect === 'sqlite') {
    while (isPunct(e[start - 1], ['||']) && e[start - 2]?.kind === 'string') start -= 2
    while (isPunct(e[end + 1], ['||']) && e[end + 2]?.kind === 'string') end += 2
  }
  return { start, end }
}

// SQLite: the parameter at i is a bound of `col [NOT] BETWEEN :a AND :b`, where the other bound is one token.
function betweenUse(e: readonly Token[], i: number, scope: Scope): Use | undefined {
  const between = kwAt(e, i - 1, 'between') && kwAt(e, i + 1, 'and') ? i - 1 : kwAt(e, i - 1, 'and') && kwAt(e, i - 3, 'between') && operandEndsAt(e, i) ? i - 3 : undefined
  if (between === undefined) return undefined
  const c = colrefTo(e, kwAt(e, between - 1, 'not') ? between - 2 : between - 1)
  return c === undefined ? undefined : typedUse(scope, c, 'scalar', undefined)
}

// SQLite: the use of the parameter at i that is a whole operand with a fixed type, with no column to read it from.
function sqliteUseAt(e: readonly Token[], i: number, scope: Scope): Use {
  const next = e[i + 1]
  if (isWordIn(e[i - 1], ['limit', 'offset']) && operandEndsAt(e, i)) return typedBy(NUMBER, 'scalar')
  const between = betweenUse(e, i, scope)
  if (between !== undefined) return between
  // CAST(:p AS T): the TS type of T.
  if (isWordIn(e[i - 2], ['cast']) && e[i - 1]?.kind === 'open' && kwAt(e, i + 1, 'as')) {
    const type = e.slice(i + 2, closeOf(e, i - 1))
    if (type.length > 0) return typedBy({ kind: 'ts', text: tsOfSqliteKind(sqliteKind(type.map((t) => t.text).join(' '))), db: undefined }, 'scalar')
  }
  // count(...) op :p and :p op count(...)
  if (isPunct(e[i - 1], COMPARISONS) && countTo(e, i - 2) && operandEndsAt(e, i)) return typedBy(NUMBER, 'scalar')
  const count = isPunct(next, COMPARISONS) ? countFrom(e, i + 2) : undefined
  if (count !== undefined && operandStartsAt(e, i) && operandEndsAt(e, count)) return typedBy(NUMBER, 'scalar')
  return { kind: 'other' }
}

// The items of the bracket e[i]..e[close] that are whole parameters, each with the column at its position in the bracket
// beside it: `(a, b) op (:c, :d)` or `(:c, :d) op (a, b)`.
function rowParams(e: readonly Token[], i: number, close: number): readonly { readonly param: Token; readonly column: ColName }[] {
  const before = isPunct(e[i - 1], COMPARISONS) && e[i - 2]?.kind === 'close' ? openOf(e, i - 2) : undefined
  const afterClose = isPunct(e[close + 1], COMPARISONS) && e[close + 2]?.kind === 'open' ? closeOf(e, close + 2) : undefined
  const side =
    before !== undefined && operandStartsAt(e, before) && operandEndsAt(e, close) ? { from: before + 1, to: i - 2 } :
    afterClose !== undefined && operandStartsAt(e, i) && operandEndsAt(e, afterClose) ? { from: close + 3, to: afterClose } :
    undefined
  if (side === undefined) return []
  const columns = split(e, side.from, side.to).map(columnOf)
  const mine = split(e, i + 1, close)
  if (mine.length !== columns.length) return []
  return mine.flatMap((item, k) => {
    const [only] = item
    const column = columns[k]
    return item.length === 1 && only !== undefined && only.kind === 'param' && column !== undefined ? [{ param: only, column }] : []
  })
}

// The use of the parameter at e[i], when it is not an item of an IN list or the value of an assignment.
function useAt(dialect: Dialect, e: readonly Token[], i: number, scope: Scope): Use {
  const t = e[i]
  if (t === undefined) return { kind: 'other' }
  const next = e[i + 1]
  if (kwAt(e, i + 1, 'is') && operandStartsAt(e, i) && (kwAt(e, i + 2, 'null') || (kwAt(e, i + 2, 'not') && kwAt(e, i + 3, 'null')))) return { kind: 'gate' }
  const left = isPunct(e[i - 1], COMPARISONS) ? colrefTo(e, i - 2) : undefined
  if (left !== undefined && operandEndsAt(e, i)) return typedUse(scope, left, 'scalar', undefined)
  const run = patternRun(dialect, e, i)
  if (isWordIn(e[run.start - 1], ['like', 'ilike']) && operandEndsAt(e, run.end)) {
    const c = colrefTo(e, kwAt(e, run.start - 2, 'not') ? run.start - 3 : run.start - 2)
    if (c !== undefined) return typedUse(scope, c, 'scalar', STRING)
  }
  const right = isPunct(next, COMPARISONS) ? colrefFrom(e, i + 2) : undefined
  if (right !== undefined && operandStartsAt(e, i) && operandEndsAt(e, right.end)) return typedUse(scope, right, 'scalar', undefined)
  // Postgres: colref = ANY(:p), colref <> ALL(:p), colref != ALL(:p)
  if (
    dialect === 'postgres' &&
    e[i - 1]?.kind === 'open' &&
    next?.kind === 'close' &&
    ((isWordIn(e[i - 2], ['any']) && isPunct(e[i - 3], ['='])) || (isWordIn(e[i - 2], ['all']) && isPunct(e[i - 3], ['<>', '!='])))
  ) {
    const c = colrefTo(e, i - 4)
    if (c !== undefined) return typedUse(scope, c, 'array', undefined)
  }
  return dialect === 'sqlite' ? sqliteUseAt(e, i, scope) : { kind: 'other' }
}

// The use of each parameter in `e`, a run of the tokens of one select or statement (also what `scope` is for). A bracketed
// subquery is left to its own scope: it is returned in `nested`. `assigned` holds, for the parameter that is the whole value
// for a column (an assignment, an item of an INSERT's source), its use. `have` tells which parameters an earlier pass has read.
export function usesIn(dialect: Dialect, e: readonly Token[], scope: Scope, assigned: ReadonlyMap<number, Use>, have: (start: number) => boolean): Found {
  const uses: ParamUse[] = []
  const nested: (readonly Token[])[] = []
  const done = new Set<number>()
  const add = (t: Token, use: Use): void => {
    done.add(t.start)
    uses.push({ name: t.text.slice(1), at: { start: t.start, length: t.text.length }, use })
  }
  for (let i = 0; i < e.length; i++) {
    const t = e[i]
    if (t === undefined) continue
    if (t.kind === 'open') {
      const close = closeOf(e, i)
      const inner = e.slice(i + 1, close)
      const list = isWordIn(e[i - 1], ['in']) ? colrefTo(e, kwAt(e, i - 2, 'not') ? i - 3 : i - 2) : undefined
      if (isWordIn(inner[0], ['select', 'with'])) {
        const words = inner.map((x) => x.text.toLowerCase()).join(' ')
        const p = inner[5]
        // SQLite: colref IN (SELECT value FROM json_each(:p)) is a list that is bound as JSON text.
        if (dialect === 'sqlite' && list !== undefined && p !== undefined && p.kind === 'param' && inner.length === 7 && words === 'select value from json_each ( ' + p.text.toLowerCase() + ' )') {
          add(p, typedUse(scope, list, 'json', undefined))
        } else if (inner.some((x) => x.kind === 'param' && !have(x.start))) {
          nested.push(inner)
        }
        i = close
      } else if (list !== undefined) {
        // colref IN (:a, :b): each parameter that is a whole item has the column type.
        for (const item of split(e, i + 1, close)) {
          const [only] = item
          if (item.length === 1 && only !== undefined && only.kind === 'param') add(only, typedUse(scope, list, 'scalar', undefined))
        }
      } else if (dialect === 'sqlite') {
        for (const { param, column } of rowParams(e, i, close)) add(param, typedUse(scope, column, 'scalar', undefined))
      }
      continue
    }
    if (t.kind !== 'param' || done.has(t.start)) continue
    add(t, assigned.get(t.start) ?? useAt(dialect, e, i, scope))
  }
  return { uses, nested }
}

// Do two uses of a parameter at one place say the same? The forms of a statement may read one place in different scopes.
export function sameUse(a: Use, b: Use): boolean {
  if (a.kind === 'typed' && b.kind === 'typed') return a.list === b.list && a.nullable === b.nullable && sameBase(a.base, b.base)
  return a.kind === b.kind
}

const typedOnly = (u: Use): u is Extract<Use, { kind: 'typed' }> => u.kind === 'typed'

// Two uses give one type when their bases are the same, or when one is TS text (a LIKE pattern is `string`) and the other is a column of that TS type.
function compatible(tsOf: TsOf, a: Base, b: Base): boolean {
  if (sameBase(a, b)) return true
  return (a.kind === 'ts' || b.kind === 'ts') && tsOf(a) !== undefined && tsOf(a) === tsOf(b)
}

type TypedParam = Omit<ParamOut, 'optional'>

// The type of each parameter of a statement, from all its uses, in order of first use. `lock` has the types that Postgres
// gave to the parameters; `gates` has the name of each /*if :p*/ part with the kind of its part.
export function typeParams(dialect: Dialect, types: TypeMap, tsOf: TsOf, uses: readonly ParamUse[], lock: readonly LockParam[], gates: ReadonlyMap<string, Gate>): readonly ParamOut[] {
  const sorted = [...uses].sort((a, b) => a.at.start - b.at.start)
  const names: string[] = []
  for (const u of sorted) if (!names.includes(u.name)) names.push(u.name)
  const typedBy = (name: string): TypedParam => {
    const mine = sorted.filter((u) => u.name === name)
    const at = mine[0]?.at ?? { start: 0, length: 0 }
    const typed = mine.map((u) => u.use).filter(typedOnly)
    const gate = mine.some((u) => u.use.kind === 'gate')
    const other = mine.some((u) => u.use.kind === 'other')
    const [first] = typed
    if (first !== undefined) {
      if (!typed.every((u) => u.list === first.list && compatible(tsOf, u.base, first.base))) return { name, at, type: { kind: 'annotate', why: { kind: 'conflict' } } }
      // A SQLite use with no shape cannot be told to have this type; Postgres gives one type to the whole parameter.
      if (dialect === 'sqlite' && other) return { name, at, type: { kind: 'annotate', why: { kind: 'shape' } } }
      return { name, at, type: { kind: 'typed', base: first.base, nullable: gate || typed.some((u) => u.nullable), list: first.list } }
    }
    if (dialect === 'sqlite') return { name, at, type: { kind: 'annotate', why: { kind: 'shape' } } }
    const type = lock.find((p) => p.name === name)?.type
    const text = type === undefined ? undefined : tsOfDbType(dialect, types, type)
    if (text === undefined) return { name, at, type: { kind: 'annotate', why: { kind: 'dbType', type } } }
    return { name, at, type: { kind: 'typed', base: { kind: 'ts', text, db: type }, nullable: gate, list: 'scalar' } }
  }
  return names.map((name): ParamOut => {
    const p = typedBy(name)
    const gate = gates.get(name)
    if (gate === undefined) return { ...p, optional: false }
    // A filter never takes null (col = NULL matches no row); a SET item or INSERT column takes it when the column does.
    return { ...p, optional: true, type: gate === 'filter' && p.type.kind === 'typed' ? { ...p.type, nullable: false } : p.type }
  })
}
