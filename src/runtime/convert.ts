// The conversions that an annotation may declare over a solved type (spec #runtime, `Fits` (2) to (6)). Each has its read, which
// proves the declared type from the value, and its bind, which turns a parameter into what the database takes: a boolean is
// INTEGER 0 or 1 (a Postgres bool reaches the reads as 0 or 1 too, src/runtime/postgres.ts), a Date is UTC text, an int8 number is a
// safe integer, a JSON value is text that a check function proved. Postgres int8, timestamps and JSON reach the reads as the server's text.
// A read that fails throws SqlDecodeError (decode.ts); a bind that fails throws SqlParamError, before the statement runs.
import { cellParser } from '../pg-types.ts'
import type { PgCell } from '../pg-types.ts'
import { decodeError, numberIfSafe } from './decode.ts'
import type { Cell, Query } from './types.ts'

export class SqlParamError extends Error {}

export function paramError(query: string, name: string, want: string): SqlParamError {
  return new SqlParamError(query + ': parameter ' + name + ': expected ' + want)
}

// INTEGER 0 or 1 (SQLite / text PG) or native boolean from native PG drivers (e.g. createPgSqlDb) as a boolean.
export function bool(v: Cell, q: Query, col: string): boolean {
  if (typeof v === 'boolean') return v
  const n = numberIfSafe(v)
  if (n === 0) return false
  if (n === 1) return true
  throw decodeError(q, col, '0 or 1', v)
}

export function boolOrNull(v: Cell, q: Query, col: string): boolean | null {
  return v === null ? null : bool(v, q, col)
}

export function bindBool(v: boolean, _q: Query, _name: string): number {
  return v ? 1 : 0
}

export function bindBoolOrNull(v: boolean | null, q: Query, name: string): number | null {
  return v === null ? null : bindBool(v, q, name)
}

const INTEGER_TEXT = /^-?\d+$/

// Postgres int8 as a number: the server's text or native bigint from native PG drivers (e.g. createPgSqlDb), when its value is in the safe range (Number() of a larger one rounds to a value that is not safe).
export function int8(v: Cell, q: Query, col: string): number {
  if (typeof v === 'bigint') {
    const n = Number(v)
    if (Number.isSafeInteger(n)) return n
  } else if (typeof v === 'string' && INTEGER_TEXT.test(v)) {
    const n = Number(v)
    if (Number.isSafeInteger(n)) return n
  }
  throw decodeError(q, col, 'an integer in the safe range', v)
}

// Postgres int8 as a bigint (the type of int8 and of count(*) until the option `types` says number): the server's text or native bigint from native PG drivers (e.g. createPgSqlDb), exact.
export function bigint(v: Cell, q: Query, col: string): bigint {
  if (typeof v === 'bigint') return v
  if (typeof v === 'string' && INTEGER_TEXT.test(v)) return BigInt(v)
  throw decodeError(q, col, 'an integer', v)
}

export function bigintOrNull(v: Cell, q: Query, col: string): bigint | null {
  return v === null ? null : bigint(v, q, col)
}

// A SQLite INTEGER as a bigint, exact: the bigint cell that the adapter gives (setReadBigInts); any other value (text, a REAL) throws.
export function int64(v: Cell, q: Query, col: string): bigint {
  if (typeof v === 'bigint') return v
  throw decodeError(q, col, 'an integer', v)
}

export function int64OrNull(v: Cell, q: Query, col: string): bigint | null {
  return v === null ? null : int64(v, q, col)
}

export function int8OrNull(v: Cell, q: Query, col: string): number | null {
  return v === null ? null : int8(v, q, col)
}

export function bindInt8(v: number, q: Query, name: string): number {
  if (Number.isSafeInteger(v)) return v
  throw paramError(q.name, name, 'an integer in the safe range')
}

export function bindInt8OrNull(v: number | null, q: Query, name: string): number | null {
  return v === null ? null : bindInt8(v, q, name)
}

// A timestamp as the database writes it, 2026-01-02 03:04:05.678+00 or with a T and a Z; with no zone it is UTC.
const TIMESTAMP = /^(\d{4}-\d\d-\d\d)[ T](\d\d:\d\d:\d\d)(\.\d+)?(Z|[+-]\d\d(?::?\d\d)?)?$/

// A timestamp or timestamptz as a Date, read as UTC (or a native Date from native PG drivers (e.g. createPgSqlDb)).
export function date(v: Cell, q: Query, col: string): Date {
  if (v instanceof Date && !Number.isNaN(v.getTime())) return v
  const m = typeof v === 'string' ? TIMESTAMP.exec(v) : null
  const [, day, time, fraction, zone] = m === null ? [] : m
  if (day !== undefined && time !== undefined) {
    const offset = zone === undefined ? 'Z' : zone.length === 3 ? zone + ':00' : zone.length === 5 ? zone.slice(0, 3) + ':' + zone.slice(3) : zone
    const d = new Date(day + 'T' + time + (fraction === undefined ? '' : fraction.slice(0, 4)) + offset)
    if (!Number.isNaN(d.getTime())) return d
  }
  throw decodeError(q, col, 'a timestamp', v)
}

export function dateOrNull(v: Cell, q: Query, col: string): Date | null {
  return v === null ? null : date(v, q, col)
}

export function bindDate(v: Date, q: Query, name: string): string {
  if (Number.isNaN(v.getTime())) throw paramError(q.name, name, 'a valid Date')
  return v.toISOString()
}

export function bindDateOrNull(v: Date | null, q: Query, name: string): string | null {
  return v === null ? null : bindDate(v, q, name)
}

// What a JSON column that no annotation gives a check function proves: any JSON value, an `unknown`. Only its type is used (`Checked<typeof anyJson>`): the
// reads and binds of such a column are `jsonAny`, with no type argument.
export function anyJson(_v: unknown): _v is unknown {
  return true
}

// The value of JSON text, or undefined when the cell is not JSON text (JSON.parse never gives undefined).
function parsed(v: Cell): unknown {
  let value: unknown = undefined
  if (typeof v === 'string') {
    try {
      value = JSON.parse(v)
    } catch (e) {
      value = undefined
    }
  }
  return value
}

// JSON text as a T, proven by the check function that the annotation names.
export function json<T>(v: Cell, q: Query, col: string, check: (value: unknown) => value is T): T {
  const value = parsed(v)
  if (value !== undefined && check(value)) return value
  throw decodeError(q, col, value !== undefined ? 'JSON that the check function accepts' : 'JSON text', v)
}

export function jsonOrNull<T>(v: Cell, q: Query, col: string, check: (value: unknown) => value is T): T | null {
  return v === null ? null : json(v, q, col, check)
}

export function jsonAny(v: Cell, q: Query, col: string): unknown {
  const value = parsed(v)
  if (value === undefined) throw decodeError(q, col, 'JSON text', v)
  return value
}

export function jsonAnyOrNull(v: Cell, q: Query, col: string): unknown {
  return v === null ? null : jsonAny(v, q, col)
}

export function bindJson<T>(v: T, q: Query, name: string, check: (value: unknown) => value is T): string {
  const text: string | undefined = check(v) ? JSON.stringify(v) : undefined
  if (text === undefined) throw paramError(q.name, name, 'JSON that the check function accepts')
  return text
}

export function bindJsonOrNull<T>(v: T | null, q: Query, name: string, check: (value: unknown) => value is T): string | null {
  return v === null ? null : bindJson(v, q, name, check)
}

export function bindJsonAny(v: unknown, q: Query, name: string): string {
  const text: string | undefined = JSON.stringify(v)
  if (text === undefined) throw paramError(q.name, name, 'JSON')
  return text
}

export function bindJsonAnyOrNull(v: unknown, q: Query, name: string): string | null {
  return v === null ? null : bindJsonAny(v, q, name)
}

// A list parameter binds once, as JSON text that `json_each(:ids)` reads (spec #rules, list parameters).
export function bindList(v: readonly (number | string)[], _q: Query, _name: string): string {
  return JSON.stringify(v)
}

export function bindListOrNull(v: readonly (number | string)[] | null, q: Query, name: string): string | null {
  return v === null ? null : bindList(v, q, name)
}

// A list or array parameter binds once, as a Postgres array literal that `= ANY($1)` or an array column reads; the server types it from the column: {1,2}, {"a","b c"}.
// A null element is an unquoted NULL; a string is always quoted, so the text "NULL" stays text.
export function bindArray(v: readonly (number | bigint | string | boolean | null)[], _q: Query, _name: string): string {
  const items: string[] = []
  for (const x of v) {
    if (x === null) {
      items.push('NULL')
    } else if (typeof x !== 'string') {
      items.push(String(x))
    } else {
      let quoted = '"'
      for (const c of x) quoted += c === '"' || c === '\\' ? '\\' + c : c
      items.push(quoted + '"')
    }
  }
  return '{' + items.join(',') + '}'
}

export function bindArrayOrNull(v: readonly (number | bigint | string | boolean | null)[] | null, q: Query, name: string): string | null {
  return v === null ? null : bindArray(v, q, name)
}

// The elements of a Postgres array literal of one dimension, the inverse of bindArray's form: `{a,NULL,"b,c","x\"y"}`. An element is a run of text up to a comma, or text in
// double quotes with a backslash before a quote or a backslash; an unquoted NULL is null, and a quoted "NULL" is the text. The server quotes every element that holds a
// brace, a comma, a quote, a backslash, a space, or no text, so any other text in a bare element, a nested brace (a second dimension) or a bound before the brace
// (`[0:1]={..}`) is not a one-dimension array.
function arrayItems(v: Cell, q: Query, col: string): (string | null)[] {
  const want = 'a Postgres array of one dimension'
  if (typeof v !== 'string' || v.length < 2 || v.charAt(0) !== '{' || v.charAt(v.length - 1) !== '}') throw decodeError(q, col, want, v)
  const end = v.length - 1
  const out: (string | null)[] = []
  let i = 1
  while (i < end) {
    if (v.charAt(i) === '"') {
      let text = ''
      let from = i + 1 // the start of the run of text that no escape cuts
      i = from
      while (i < end && v.charAt(i) !== '"') {
        if (v.charAt(i) === '\\') {
          text += v.slice(from, i) + v.charAt(i + 1)
          i += 2
          from = i
        } else {
          i++
        }
      }
      if (i >= end) throw decodeError(q, col, want, v) // no closing quote
      out.push(text + v.slice(from, i))
      i++
    } else {
      const from = i
      while (i < end && v.charAt(i) !== ',') {
        if ('{}"\\'.includes(v.charAt(i))) throw decodeError(q, col, want, v)
        i++
      }
      const bare = v.slice(from, i)
      if (bare === '') throw decodeError(q, col, want, v)
      out.push(bare === 'NULL' ? null : bare)
    }
    if (i < end) {
      if (v.charAt(i) !== ',' || i + 1 === end) throw decodeError(q, col, want, v) // a comma that no element follows
      i++
    }
  }
  return out
}

// A Postgres array column: its literal, the server's text, as the cell of each element in the cell that the element type gives (`cell`: a number, 0 or 1, or the text), NULL being null.
// The generated code reads each cell with the read of the element type, `.map((item) => text(item, q, 'col'))`, so an element is held as it is held outside an array and a NULL element
// throws at a read that does not take NULL. The array is of one concrete type: a generic `T[]` filled with `string | null` is refused natively (generic:array-of-null-only-elements).
export function pgCells(v: Cell, q: Query, col: string, cell: PgCell): (string | number | null)[] {
  const parse = cellParser(cell)
  const out: (string | number | null)[] = []
  for (const item of arrayItems(v, q, col)) out.push(item === null ? null : parse(item))
  return out
}

export function pgCellsOrNull(v: Cell, q: Query, col: string, cell: PgCell): (string | number | null)[] | null {
  return v === null ? null : pgCells(v, q, col, cell)
}

// The value of a parameter of an /*if :p*/ part that is on, so it is not undefined; in a filter, null is no value either:
// `col = NULL` matches no row, so an untyped caller that passes null gets an error, and not an empty result.
export function onFilter<T>(v: T | null | undefined, q: Query, name: string): T {
  if (v === null || v === undefined) throw paramError(q.name, name, 'a value, or undefined to leave the filter off')
  return v
}

// The value of a parameter of an optional SET item or INSERT column that is on: null is a value there (it sets NULL).
export function onItem<T>(v: T | undefined, q: Query, name: string): T {
  if (v === undefined) throw paramError(q.name, name, 'a value, or undefined to leave the column as it is')
  return v
}
