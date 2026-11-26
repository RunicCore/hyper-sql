// Select item typing (spec #rules, "Select items"). Each item of a select list is typed by one closed table of forms:
// a column, count, a window rank, coalesce, a literal, a JSON object or array of values (json-shape.ts), also as a scalar subquery; every other expression is `T | null` for Postgres (T from the
// lock) and annotate for SQLite. A form is read from the item's tokens: there is no expression grammar. The rule decides
// nullability; the base type comes from the lock when the lock has one (Postgres), else from the rule. Pure.
import type { Dialect } from './dialect.ts'
import { PG_INT8 } from '../pg-types.ts'
import { UNKNOWN_VALUE, sameShape } from './json-shape.ts'
import type { JsonArray, JsonField, JsonNode, JsonObject, JsonShape } from './json-shape.ts'
import { isKeyword, nameOf } from './lexer.ts'
import type { Token } from './lexer.ts'
import type { LockColumn, LockOrigin } from './lock.ts'
import type { Finding, Place } from './place.ts'
import { typingMessage } from './problems.ts'
import type { AnnotateWhy } from './problems.ts'
import { closedEntry, fold, resolve, sameBase } from './scope.ts'
import type { Base, Col, Scope, ScopeBuild } from './scope.ts'
import { readShape } from './shape.ts'
import type { FromTree, SelectItem } from './shape.ts'
import { MERGE_ACTION_TS, integerType, tsOfDbType } from './typemap.ts'
import type { TypeMap } from './typemap.ts'

// The type of one output column: a base type that may be null, the JSON object or array that the item builds, or a request for an annotation.
export type ItemType =
  | { readonly kind: 'typed'; readonly base: Base; readonly nullable: boolean }
  | { readonly kind: 'json'; readonly shape: JsonNode }
  | { readonly kind: 'annotate'; readonly why: AnnotateWhy }

// Do two output columns of two forms of one statement give the row one entry? An annotation is needed in both or in neither.
export function sameItemType(a: ItemType, b: ItemType): boolean {
  if (a.kind === 'annotate' || b.kind === 'annotate') return a.kind === b.kind
  if (a.kind === 'json') return b.kind === 'json' && sameShape(a.shape, b.shape)
  if (b.kind === 'json') return false
  return a.nullable === b.nullable && sameBase(a.base, b.base)
}

export interface OutCol {
  readonly name: string
  readonly at: Place // the whole select item: a Problem over it is the "annotate" error
  // The word of the SQL that gives the name (the alias, the column of u.id, the function), so that the Row's key is that text.
  // Undefined for a name that no one word gives (a column of a *).
  readonly ref: Place | undefined
  readonly type: ItemType
}

export interface Typing {
  readonly cols: readonly OutCol[]
  readonly findings: readonly Finding[]
}

// The scope of the FROM of a subquery in a select item (built by query.ts, which knows the tables and CTEs).
export type SubScope = (from: FromTree | undefined) => ScopeBuild

// What the rules need from the select around one item.
interface Env {
  readonly dialect: Dialect
  readonly types: TypeMap
  readonly scope: Scope
  readonly outer: Env | undefined // the select around a subquery, whose columns the subquery may read (correlation)
  readonly sub: SubScope
  readonly collapsed: boolean // an aggregate and no GROUP BY: one row from an empty input, so any column may be NULL
  readonly subtotals: readonly Subtotal[] // the columns inside the ROLLUP, CUBE or GROUPING SETS brackets of the GROUP BY
  readonly grandTotal: boolean // the GROUP BY holds ROLLUP, CUBE, GROUPING SETS or (): a grand-total row exists even over an empty input, so an aggregate in it sees no rows
  readonly tsOf: TsOf
  readonly findings: Finding[]
}

const AGGREGATES = [
  'count', 'sum', 'avg', 'min', 'max', 'total', 'group_concat', 'string_agg', 'array_agg', 'json_agg', 'jsonb_agg',
  'json_group_array', 'json_group_object', 'json_object_agg', 'jsonb_object_agg', 'bool_and', 'bool_or', 'every', 'bit_and', 'bit_or',
]
const RANKS = ['row_number', 'rank', 'dense_rank']
// The function that builds a JSON object from key and value pairs, and the aggregate that collects values into a JSON array.
const JSON_OBJECT: { readonly [dialect in Dialect]: string } = { postgres: 'json_build_object', sqlite: 'json_object' }
const JSON_ARRAY: { readonly [dialect in Dialect]: string } = { postgres: 'json_agg', sqlite: 'json_group_array' }
const MERGE_ACTION: Base = { kind: 'ts', text: MERGE_ACTION_TS, db: 'text' }
// A word that ends an operand without being an alias, and a word after which a name is not an alias.
const ENDS_EXPRESSION = ['end', 'null', 'true', 'false', 'current_date', 'current_time', 'current_timestamp', 'localtime', 'localtimestamp']
const BEFORE_OPERAND = ['and', 'or', 'not', 'is', 'in', 'like', 'ilike', 'glob', 'regexp', 'match', 'between', 'then', 'else', 'when', 'case', 'collate', 'from', 'distinct', 'escape', 'similar', 'to', 'at', 'filter', 'over']
const NOT_A_COLUMN = [...ENDS_EXPRESSION, 'current_user', 'session_user', 'user']

// A column that a ROLLUP, CUBE or GROUPING SETS of the GROUP BY lists: a subtotal row holds NULL there.
interface Subtotal {
  readonly qualifier: string | undefined // folded
  readonly name: string // folded
}

// The TS type of a base type, or undefined when the lock has no such column.
export type TsOf = (base: Base) => string | undefined

export function isName(t: Token): boolean {
  return t.kind === 'word' || t.kind === 'quoted'
}

export function isWordIn(t: Token | undefined, words: readonly string[]): boolean {
  return t !== undefined && t.kind === 'word' && words.includes(t.text.toLowerCase())
}

function placeOf(tokens: readonly Token[]): Place {
  const first = tokens[0]
  const last = tokens[tokens.length - 1]
  if (first === undefined || last === undefined) return { start: 0, length: 0 }
  return { start: first.start, length: last.start + last.text.length - first.start }
}

// The index of the close bracket of the open bracket at i (the end of the run when it has none).
export function closeOf(e: readonly Token[], i: number): number {
  let depth = 0
  for (let k = i; k < e.length; k++) {
    const t = e[k]
    if (t?.kind === 'open') depth++
    else if (t?.kind === 'close' && --depth === 0) return k
  }
  return e.length
}

// The runs between the depth-0 commas of e[from, to).
export function split(e: readonly Token[], from: number, to: number): readonly (readonly Token[])[] {
  const parts: Token[][] = []
  let part: Token[] = []
  let depth = 0
  for (let k = from; k < to; k++) {
    const t = e[k]
    if (t === undefined) continue
    if (t.kind === 'open') depth++
    else if (t.kind === 'close') depth--
    if (depth === 0 && t.text === ',') {
      parts.push(part)
      part = []
    } else {
      part.push(t)
    }
  }
  if (part.length > 0 || parts.length > 0) parts.push(part)
  return parts
}

// The item without its alias: `expr AS name`, or `expr name` when the word before the name ends an operand.
function splitAlias(item: readonly Token[]): { readonly expr: readonly Token[]; readonly alias: string | undefined } {
  const n = item.length
  const last = item[n - 1]
  const prev = item[n - 2]
  if (last === undefined || prev === undefined || !isName(last)) return { expr: item, alias: undefined }
  if (n >= 3 && isKeyword(prev, 'as')) return { expr: item.slice(0, n - 2), alias: nameOf(last) }
  const endsOperand = prev.kind === 'close' || prev.kind === 'number' || prev.kind === 'string' || prev.kind === 'param' || prev.kind === 'quoted' ||
    (prev.kind === 'word' && !isWordIn(prev, BEFORE_OPERAND))
  if (!endsOperand || isWordIn(last, ENDS_EXPRESSION)) return { expr: item, alias: undefined }
  return { expr: item.slice(0, n - 1), alias: nameOf(last) }
}

// A function call at the start of e: its name, its arguments, and the index after its brackets.
interface Call {
  readonly name: string
  readonly args: readonly (readonly Token[])[]
  readonly after: number
}

function callOf(e: readonly Token[]): Call | undefined {
  const [f, open] = e
  if (f === undefined || open === undefined || f.kind !== 'word' || open.kind !== 'open' || open.text !== '(') return undefined
  const close = closeOf(e, 1)
  return { name: f.text.toLowerCase(), args: split(e, 2, close), after: close + 1 }
}

// The FILTER (..) and OVER (..) | OVER name that follow a call from e[from]: where they end, and whether OVER is one.
function suffixOf(e: readonly Token[], from: number): { readonly over: boolean; readonly end: number } {
  let i = from
  let over = false
  for (;;) {
    const t = e[i]
    if (t !== undefined && isKeyword(t, 'filter') && e[i + 1]?.kind === 'open') {
      i = closeOf(e, i + 1) + 1
    } else if (t !== undefined && isKeyword(t, 'over')) {
      over = true
      i = e[i + 1]?.kind === 'open' ? closeOf(e, i + 1) + 1 : i + 2
    } else {
      return { over, end: i }
    }
  }
}

// Does the list hold an aggregate (not a window call, not inside a subquery)?
function hasAggregate(e: readonly Token[]): boolean {
  for (let i = 0; i < e.length; i++) {
    const t = e[i]
    if (t === undefined) continue
    if (t.kind === 'open' && isWordIn(e[i + 1], ['select', 'with'])) {
      i = closeOf(e, i)
    } else if (isWordIn(t, AGGREGATES) && e[i + 1]?.kind === 'open' && !suffixOf(e, closeOf(e, i + 1) + 1).over) {
      return true
    }
  }
  return false
}

function isStar(item: readonly Token[]): { readonly qualifier: string | undefined } | undefined {
  const [a, b, c] = item
  if (a !== undefined && item.length === 1 && a.kind === 'punct' && a.text === '*') return { qualifier: undefined }
  if (a !== undefined && b !== undefined && c !== undefined && item.length === 3 && isName(a) && b.text === '.' && c.kind === 'punct' && c.text === '*') return { qualifier: nameOf(a) }
  return undefined
}

// [name] or [qualifier . name]: a bare column.
export function columnOf(e: readonly Token[]): { readonly qualifier: string | undefined; readonly name: string } | undefined {
  const [a, b, c] = e
  if (a === undefined || !isName(a) || isWordIn(a, NOT_A_COLUMN)) return undefined
  if (e.length === 1) return { qualifier: undefined, name: nameOf(a) }
  if (e.length === 3 && b?.text === '.' && c !== undefined && isName(c)) return { qualifier: nameOf(a), name: nameOf(c) }
  return undefined
}

const PLAIN_INTEGER = /^\d+$/
const DECIMAL = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/
const INT4_MAX = '2147483647'
const INT8_MAX = '9223372036854775807'

// Whether the digits (no sign) are at most `max`: fewer digits, or as many and not above it as text.
function digitsAtMost(digits: string, max: string): boolean {
  const own = digits.replace(/^0+(?=\d)/, '')
  return own.length < max.length || (own.length === max.length && own <= max)
}

// The Postgres type that the server gives a number literal: int4, int8 when the integer is larger, numeric for a point or an exponent;
// undefined for a form that this rule does not read (0x1F, 1_000).
function numberLiteralType(text: string): string | undefined {
  if (PLAIN_INTEGER.test(text)) return digitsAtMost(text, INT4_MAX) ? 'int4' : digitsAtMost(text, INT8_MAX) ? PG_INT8 : 'numeric'
  return DECIMAL.test(text) ? 'numeric' : undefined
}

// The token of a number or string literal, with an optional sign (a string takes none).
function literalOf(e: readonly Token[]): Token | undefined {
  const sign = e.length === 2 && e[0]?.kind === 'punct' && (e[0].text === '-' || e[0].text === '+')
  const t = sign ? e[1] : e.length === 1 ? e[0] : undefined
  return t?.kind === 'number' || (t?.kind === 'string' && !sign) ? t : undefined
}

// The base type of a literal when the lock gave none (a literal in a CTE or a subquery, which the lock does not describe), or undefined
// for a form that no rule reads. A Postgres number carries the type that the server gives it, so its read is the one of that type (a literal
// past int4 is int8, which the adapter gives as text); a string is text.
function literalBase(dialect: Dialect, types: TypeMap, t: Token): Base | undefined {
  if (t.kind === 'string') return { kind: 'ts', text: 'string', db: undefined }
  if (dialect === 'sqlite') return { kind: 'ts', text: 'number', db: undefined }
  const db = numberLiteralType(t.text)
  const text = db === undefined ? undefined : tsOfDbType(dialect, types, db)
  return db === undefined || text === undefined ? undefined : { kind: 'ts', text, db }
}

// The base type that the lock gives. SQLite gives none for anything but a column, and a column comes from the scope.
export function lockBase(dialect: Dialect, types: TypeMap, lock: LockColumn | undefined): Base | undefined {
  if (dialect !== 'postgres' || lock?.type === undefined) return undefined
  const text = tsOfDbType(dialect, types, lock.type)
  return text === undefined ? undefined : { kind: 'ts', text, db: lock.type }
}

function typed(base: Base, nullable: boolean): ItemType {
  return { kind: 'typed', base, nullable }
}

function annotate(why: AnnotateWhy): ItemType {
  return { kind: 'annotate', why }
}

// No rule and no lock gave a base type.
function noBase(dialect: Dialect, lock: LockColumn | undefined): ItemType {
  return annotate(dialect === 'sqlite' ? { kind: 'expression' } : { kind: 'dbType', type: lock?.type })
}

function sameOrigin(a: LockOrigin, table: string, column: string): boolean {
  return fold(a.table) === fold(table) && fold(a.column) === fold(column)
}

// The lock's origin for an item must be the column that the query text resolves to: the origin that the column's entry names (a SQLite
// view column, json_each), else the column of its base. A base that fell back to TS text (a column of a set operation) names no
// column: the origin must then be a column of that TS type.
function agrees(env: Env, origin: LockOrigin | undefined, col: Col): boolean {
  if (origin === undefined) return true
  if (col.origin !== undefined) return sameOrigin(origin, col.origin.table, col.origin.column)
  const base = col.base
  if (base === undefined) return false
  if (base.kind === 'ts') return env.tsOf({ kind: 'column', table: origin.table, column: origin.column }) === base.text
  return sameOrigin(origin, base.table, base.column)
}

// Does the select make the column NULL on a row that the table has no NULL in: one row from an empty input, or a subtotal row?
function grouped(env: Env, col: Col, qualifier: string | undefined): boolean {
  return env.collapsed || env.subtotals.some((s) => s.name === fold(col.name) && (s.qualifier === undefined || qualifier === undefined || s.qualifier === qualifier))
}

// A column of the scope read as a select item (also each column of * and t.*).
// `qualifier` is the alias that the item names the column by, folded, or undefined for a bare name.
function typeColumn(env: Env, col: Col, qualifier: string | undefined, lock: LockColumn | undefined): ItemType {
  if (!agrees(env, lock?.origin, col)) return annotate({ kind: 'origin' })
  const base = col.base ?? lockBase(env.dialect, env.types, lock)
  if (base === undefined) return noBase(env.dialect, lock)
  return typed(base, col.nullable || grouped(env, col, qualifier))
}

// A column of an entry that the mapper cannot list. At the top of a statement Postgres reports the type of a column of a LATERAL subquery, a
// table function, unnest or VALUES, and nothing says that it is not NULL, so it is that type or null (as any expression is): a `-- @col`
// annotation can still drop the null. SQLite has no type for any of them: an annotation is needed. (Inside a CTE or a subquery the column has no base,
// and the item that reads it takes the lock's type, as every Postgres expression does.)
function opaque(env: Env, why: AnnotateWhy, lock: LockColumn | undefined): ItemType {
  if (env.dialect !== 'postgres' || lock?.type === undefined || why.kind !== 'call') return annotate(why)
  const base = lockBase(env.dialect, env.types, lock)
  return base === undefined ? noBase(env.dialect, lock) : typed(base, true)
}

// The key of a JSON object pair: a string literal with no quote inside it.
function jsonKey(e: readonly Token[]): string | undefined {
  const [t] = e
  return e.length === 1 && t?.kind === 'string' && t.text.startsWith("'") && !t.text.slice(1, -1).includes("'") ? t.text.slice(1, -1) : undefined
}

// The index of the ORDER BY that ends the value of an aggregate (the run's end when it has none).
function orderByAt(e: readonly Token[]): number {
  let depth = 0
  for (let k = 0; k < e.length; k++) {
    const t = e[k]
    if (t?.kind === 'open') depth++
    else if (t?.kind === 'close') depth--
    else if (depth === 0 && isWordIn(t, ['order']) && isWordIn(e[k + 1], ['by'])) return k
  }
  return e.length
}

// `x::T` or `CAST(x AS T)` with T one word: the operand and the type name.
function castOf(e: readonly Token[]): { readonly operand: readonly Token[]; readonly type: string } | undefined {
  const n = e.length
  const last = e[n - 1]
  if (n >= 3 && e[n - 2]?.text === '::' && last?.kind === 'word') return { operand: e.slice(0, n - 2), type: last.text.toLowerCase() }
  const call = callOf(e)
  const [arg] = call === undefined ? [] : call.args
  const type = arg?.[arg.length - 1]
  const as = arg?.[arg.length - 2]
  if (call?.name === 'cast' && call.after === n && call.args.length === 1 && arg !== undefined && type?.kind === 'word' && as !== undefined && isKeyword(as, 'as')) return { operand: arg.slice(0, -2), type: type.text.toLowerCase() }
  return undefined
}

// One value of a JSON object or array. A column takes its base type and nullability from the scope: inside the aggregate that makes an
// array (`aggregated`) the select's empty input and subtotal rows add no NULL. A literal is typed by its form, a nested object or array is
// read the same way, a cast takes the JSON meaning of its type (the way to give a numeric a type: `x::text` or `x::float8`), and any other value is `unknown`.
function jsonValue(env: Env, e: readonly Token[], aggregated: boolean): JsonShape {
  const cast = castOf(e)
  if (cast !== undefined) {
    const operand = jsonValue(env, cast.operand, aggregated)
    const text = tsOfDbType(env.dialect, env.types, cast.type)
    return operand.kind !== 'value' || text === undefined ? UNKNOWN_VALUE : { kind: 'value', base: { kind: 'ts', text, db: cast.type }, nullable: operand.nullable }
  }
  const column = columnOf(e)
  if (column !== undefined) return columnValue(env, column, aggregated)
  const literal = literalOf(e)
  if (literal !== undefined) {
    const base = literalBase(env.dialect, env.types, literal)
    return base === undefined ? UNKNOWN_VALUE : { kind: 'value', base, nullable: false }
  }
  return jsonNode(env, e, aggregated) ?? UNKNOWN_VALUE
}

// A column as a value of JSON: from the scope of its select, else (a correlated subquery) from the select around it. An outer column is not
// inside the aggregate of the subquery, so the outer select's own empty input and subtotal rows apply to it.
function columnValue(env: Env, column: { readonly qualifier: string | undefined; readonly name: string }, aggregated: boolean): JsonShape {
  const r = resolve(env.scope, column.qualifier, column.name)
  if (r.kind === 'annotate' && r.why.kind === 'unresolved' && env.outer !== undefined) return columnValue(env.outer, column, false)
  if (r.kind !== 'found' || r.col.base === undefined) return UNKNOWN_VALUE
  return { kind: 'value', base: r.col.base, nullable: r.col.nullable || (!aggregated && grouped(env, r.col, column.qualifier === undefined ? undefined : fold(column.qualifier))) }
}

// The pairs of json_build_object or json_object: an even count of arguments whose keys are string literals, each once.
function jsonObject(env: Env, args: readonly (readonly Token[])[], aggregated: boolean): JsonObject | undefined {
  const fields: JsonField[] = []
  for (let i = 0; i < args.length; i += 2) {
    const key = jsonKey(args[i] ?? [])
    const value = args[i + 1]
    if (key === undefined || value === undefined || fields.some((f) => f.key === key)) return undefined
    fields.push({ key, value: jsonValue(env, value, aggregated) })
  }
  return fields.length === 0 ? undefined : { kind: 'object', fields, nullable: false }
}

// json_agg or json_group_array over one value (an ORDER BY after it is read and left out; DISTINCT is not read). Over no rows json_agg gives NULL: when the
// select has no GROUP BY, or has a grand-total row (ROLLUP, CUBE, GROUPING SETS, ()), or a FILTER may leave a group with none. json_group_array gives [].
function jsonArray(env: Env, e: readonly Token[], call: Call, filtered: boolean): JsonArray | undefined {
  const inside = e.slice(2, call.after - 1)
  if (isWordIn(inside[0], ['distinct', 'all'])) return undefined
  return { kind: 'array', item: jsonValue(env, inside.slice(0, orderByAt(inside)), true), nullable: env.dialect === 'postgres' && (env.collapsed || env.grandTotal || filtered) }
}

// The object or array that the tokens build, or undefined for any other form.
function jsonNode(env: Env, e: readonly Token[], aggregated: boolean): JsonNode | undefined {
  const call = callOf(e)
  if (call === undefined) return undefined
  const suffix = suffixOf(e, call.after)
  if (call.name === JSON_OBJECT[env.dialect] && call.after === e.length) return jsonObject(env, call.args, aggregated)
  if (call.name === JSON_ARRAY[env.dialect] && !suffix.over && suffix.end === e.length) return jsonArray(env, e, call, suffix.end > call.after)
  return undefined
}

// `( SELECT <one object or array> FROM .. )`, typed in the scope of the subquery with the select around it visible. The subquery gives its value
// exactly once only when it aggregates with no GROUP BY and has no HAVING, LIMIT, OFFSET or FETCH; in any other case it can give no row, and then
// the scalar is NULL. A form that this does not read (a set operation, a WITH list, a NATURAL or USING join, a second item) is none: it keeps the type of any expression.
function jsonSubquery(env: Env, e: readonly Token[]): JsonNode | undefined {
  if (e[0]?.kind !== 'open' || closeOf(e, 0) !== e.length - 1 || !isWordIn(e[1], ['select'])) return undefined
  const read = readShape(e.slice(1, -1))
  if (read.kind === 'bad' || read.query.ctes.length > 0 || read.query.body.kind !== 'select') return undefined
  const arms = read.query.body.arms
  const [arm] = arms
  const [item] = arm === undefined ? [] : arm.items
  if (arm === undefined || arms.length !== 1 || arm.items.length !== 1 || item === undefined) return undefined
  const built = env.sub(arm.from)
  if (built.findings.length > 0) return undefined
  const inner = selectEnv(env, arm.items, arm.group, built.scope, env)
  const node = jsonNode(inner, splitAlias(item).expr, false)
  return node === undefined || (inner.collapsed && !arm.cut) ? node : nullable(node)
}

// The node that can be NULL. The two cases are written out: a native build refuses a spread of the union.
function nullable(node: JsonNode): JsonNode {
  return node.kind === 'array' ? { kind: 'array', item: node.item, nullable: true } : { kind: 'object', fields: node.fields, nullable: true }
}

// The object or array that an item builds: the call itself, or a scalar subquery that selects it.
function jsonItem(env: Env, e: readonly Token[]): JsonNode | undefined {
  return jsonNode(env, e, false) ?? jsonSubquery(env, e)
}

// `[]` as a string literal: the empty list that coalesce gives json_agg over no rows.
function isEmptyList(e: readonly Token[]): boolean {
  const [t] = e
  return e.length === 1 && t?.kind === 'string' && t.text === "'[]'"
}

function typeExpr(env: Env, e: readonly Token[], at: Place, lock: LockColumn | undefined): ItemType {
  const column = columnOf(e)
  if (column !== undefined) {
    const r = resolve(env.scope, column.qualifier, column.name)
    switch (r.kind) {
      case 'found': return typeColumn(env, r.col, column.qualifier === undefined ? undefined : fold(column.qualifier), lock)
      case 'ambiguous':
        env.findings.push({ at, message: typingMessage({ kind: 'ambiguous', name: column.name }) })
        return annotate({ kind: 'unresolved', name: column.name })
      case 'annotate': return opaque(env, r.why, lock)
    }
  }
  const literal = literalOf(e)
  if (literal !== undefined) {
    const base = lockBase(env.dialect, env.types, lock) ?? literalBase(env.dialect, env.types, literal)
    return base === undefined ? noBase(env.dialect, lock) : typed(base, false)
  }
  const json = jsonItem(env, e)
  if (json !== undefined) return { kind: 'json', shape: json }
  const call = callOf(e)
  if (call !== undefined) {
    const suffix = suffixOf(e, call.after)
    const whole = suffix.end === e.length
    // count and the ranks are integers: int8 for Postgres, number for SQLite.
    const integer: Base = { kind: 'ts', text: integerType(env.dialect, env.types), db: env.dialect === 'postgres' ? PG_INT8 : undefined }
    if (whole && call.name === 'merge_action' && call.args.length === 0) return typed(MERGE_ACTION, false)
    if (whole && call.name === 'count') return typed(lockBase(env.dialect, env.types, lock) ?? integer, false)
    if (whole && suffix.over && call.args.length === 0 && RANKS.includes(call.name)) return typed(lockBase(env.dialect, env.types, lock) ?? integer, false)
    if (call.name === 'coalesce' && call.after === e.length) {
      const [list, empty] = call.args
      const array = call.args.length === 2 && list !== undefined && empty !== undefined && isEmptyList(empty) ? jsonItem(env, list) : undefined
      if (array?.kind === 'array') return { kind: 'json', shape: { ...array, nullable: false } }
      const args = call.args.map((arg) => typeExpr(env, arg, at, undefined))
      const fixed = args.find((t) => t.kind === 'typed' && !t.nullable)
      if (fixed !== undefined && fixed.kind === 'typed') {
        const fromLock = lockBase(env.dialect, env.types, lock)
        if (fromLock !== undefined) return typed(fromLock, false)
        // Without the database's type the arguments must agree: coalesce(name, 0) has no one TS type.
        const texts = args.flatMap((t) => (t.kind === 'typed' ? [env.tsOf(t.base)] : []))
        if (texts.some((x) => x === undefined || x !== texts[0])) return annotate({ kind: 'mixed' })
        return typed(fixed.base, false)
      }
    }
  }
  const base = lockBase(env.dialect, env.types, lock)
  return base === undefined ? noBase(env.dialect, lock) : typed(base, true)
}

// The output name of an item that has no alias: a column's name, or the name of a function that is the whole item.
function nameOfItem(e: readonly Token[]): { readonly name: string; readonly token: Token } | undefined {
  const column = columnOf(e)
  const last = e[e.length - 1]
  if (column !== undefined && last !== undefined) return { name: column.name, token: last }
  const call = callOf(e)
  const first = e[0]
  return call !== undefined && call.after === e.length && first !== undefined ? { name: call.name, token: first } : undefined
}

// What the GROUP BY makes of the columns: those inside the brackets of each ROLLUP, CUBE and GROUPING SETS (a column outside them keeps its nullability),
// and whether it has a grand-total row (those three, or an empty set `()`).
interface Grouping {
  readonly subtotals: readonly Subtotal[]
  readonly grandTotal: boolean
}

function groupingOf(group: readonly Token[] | undefined): Grouping {
  const out: Subtotal[] = []
  let grandTotal = false
  if (group === undefined) return { subtotals: out, grandTotal }
  for (let i = 0; i < group.length; i++) {
    const before = group[i - 1]
    if (group[i]?.kind === 'open' && group[i + 1]?.kind === 'close' && (before === undefined || before.text === ',' || before.text === '(')) grandTotal = true // `()`, not a call
    const open = group[i + (isWordIn(group[i], ['grouping']) ? 1 : 0) + 1]
    if (!(isWordIn(group[i], ['rollup', 'cube']) || (isWordIn(group[i], ['grouping']) && isWordIn(group[i + 1], ['sets']))) || open?.kind !== 'open') continue
    grandTotal = true
    const from = group.indexOf(open, i)
    const to = closeOf(group, from)
    for (let k = from + 1; k < to; k++) {
      const t = group[k]
      if (t === undefined || !isName(t)) continue
      const next = group[k + 1]
      const name = group[k + 2]
      if (next?.text === '.' && name !== undefined && isName(name)) {
        out.push({ qualifier: fold(nameOf(t)), name: fold(nameOf(name)) })
        k += 2
      } else {
        out.push({ qualifier: undefined, name: fold(nameOf(t)) })
      }
    }
  }
  return { subtotals: out, grandTotal }
}

// What the rules need from one select: its scope as the dialect sees it, and what its GROUP BY makes of the columns. `outer` is the select around it, if it is a subquery.
function selectEnv(from: Pick<Env, 'dialect' | 'types' | 'tsOf' | 'findings' | 'sub'>, items: readonly SelectItem[], group: readonly Token[] | undefined, scope: Scope, outer: Env | undefined): Env {
  const grouping = groupingOf(group)
  return {
    dialect: from.dialect,
    types: from.types,
    scope: from.dialect === 'sqlite' ? scope.map(closedEntry) : scope,
    outer,
    sub: from.sub,
    collapsed: group === undefined && items.some(hasAggregate),
    subtotals: grouping.subtotals,
    grandTotal: grouping.grandTotal,
    tsOf: from.tsOf,
    findings: from.findings,
  }
}

// The output columns of a list of items (a select list, or a RETURNING list) over a scope, with the finding of each form
// that is refused. `group` is the GROUP BY list of the select, if any. `lock` is the lock's list of output columns of the
// statement, in order.
export function typeItems(dialect: Dialect, types: TypeMap, tsOf: TsOf, sub: SubScope, items: readonly SelectItem[], group: readonly Token[] | undefined, built: ScopeBuild, lock: readonly LockColumn[]): Typing {
  const findings: Finding[] = [...built.findings]
  const env = selectEnv({ dialect, types, tsOf, findings, sub }, items, group, built.scope, undefined)
  const cols: OutCol[] = []
  for (const item of items) {
    if (item.length === 0) continue
    const at = placeOf(item)
    const star = isStar(item)
    if (star !== undefined) {
      const entries = env.scope.filter((e) => star.qualifier === undefined || e.alias === fold(star.qualifier))
      if (entries.length === 0) findings.push({ at, message: typingMessage({ kind: 'star', what: star.qualifier ?? 'the query' }) })
      for (const e of entries) {
        if (e.kind === 'opaque') findings.push({ at, message: typingMessage({ kind: 'star', what: e.alias }) })
        else for (const col of e.cols) cols.push({ name: col.name, at, ref: undefined, type: typeColumn(env, col, e.alias, lock[cols.length]) })
      }
      continue
    }
    const { expr, alias } = splitAlias(item)
    const slot = lock[cols.length]
    const written = nameOfItem(expr)
    const nameToken = alias === undefined ? written?.token : item[item.length - 1]
    cols.push({ name: slot?.name ?? alias ?? written?.name ?? '', at, ref: nameToken === undefined ? undefined : { start: nameToken.start, length: nameToken.text.length }, type: typeExpr(env, expr, at, slot) })
  }
  const seen = new Set<string>()
  for (const c of cols) {
    if (c.name === '') continue
    if (seen.has(fold(c.name))) findings.push({ at: c.at, message: typingMessage({ kind: 'duplicate', name: c.name }) })
    seen.add(fold(c.name))
  }
  return { cols, findings }
}
