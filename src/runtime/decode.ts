// The typed reads of a generated query function (spec #runtime). A read takes one value of a row, tests it once and
// returns it narrowed, with no cast; a value of another type throws SqlDecodeError that names the query and the column.
// So a wrong database value never reaches the caller as a wrong type. `xOrNull` is the read of a column that may hold NULL.
// The conversions (a boolean, a Date, a JSON value) are in convert.ts. A read throws at the call: HyperTS refuses `return fail(..)`.
import type { Cell, Query } from './types.ts'

export class SqlDecodeError extends Error {}

// A SQLite INTEGER reaches the reads as a bigint (the adapter sets setReadBigInts, so a value above 2^53 is exact): the number that it is when
// that is a safe integer, else the bigint. Number() of a bigint beyond the safe range rounds to a value that is not safe either, so the test is exact.
// Every read below that takes a number takes the cell through this.
export function numberIfSafe(v: number | bigint): number | bigint
export function numberIfSafe(v: Cell): Cell
export function numberIfSafe(v: Cell): Cell {
  if (typeof v !== 'bigint') return v
  const n = Number(v)
  return Number.isSafeInteger(n) ? n : v
}

// What a value is, for a message: never the value itself, which may be data. A safe integer is a number, as the reads take it.
function describe(cell: Cell): string {
  const v = numberIfSafe(cell)
  if (v === undefined) return 'no value'
  if (v === null) return 'NULL'
  if (typeof v === 'string') return 'text'
  if (typeof v === 'number') return 'a number'
  if (typeof v === 'bigint') return 'a bigint'
  if (typeof v === 'boolean') return 'a boolean'
  if (v instanceof Date) return 'a Date'
  return 'a BLOB'
}

export function decodeError(q: Query, col: string, want: string, got: Cell): SqlDecodeError {
  return new SqlDecodeError(q.name + ': column ' + col + ': expected ' + want + ', got ' + describe(got))
}

// A query that gave a row count its annotation did not claim.
export function rowsError(q: Query, what: string): SqlDecodeError {
  return new SqlDecodeError(q.name + ': ' + what)
}

// An INTEGER read as a number must be a safe integer; a larger one needs `@type bigint` (its error, not the driver's).
export function int(v: Cell, q: Query, col: string): number {
  const n = numberIfSafe(v)
  if (typeof n === 'number' && Number.isSafeInteger(n)) return n
  throw decodeError(q, col, 'an integer in the safe range', v)
}

export function real(v: Cell, q: Query, col: string): number {
  const n = numberIfSafe(v) // a NUMERIC column or an expression that holds a whole number gives a bigint too
  if (typeof n === 'number') return n
  throw decodeError(q, col, 'a number', v)
}

export function text(v: Cell, q: Query, col: string): string {
  if (typeof v === 'string') return v
  throw decodeError(q, col, 'text', v)
}

// A text or a number that is one of `labels`, as that label: the read of an annotation that declares a union of string or number literals.
export function label<T extends string | number>(v: Cell, q: Query, col: string, labels: readonly T[]): T {
  const n = numberIfSafe(v)
  if (typeof n === 'string' || typeof n === 'number') {
    for (const l of labels) if (l === n) return l
  }
  throw decodeError(q, col, 'one of ' + labels.join(', '), v)
}

export function blob(v: Cell, q: Query, col: string): Uint8Array {
  if (v instanceof Uint8Array) return v
  throw decodeError(q, col, 'a BLOB', v)
}

// Any value but NULL: the column type `ANY`. An integer is a number when it is a safe one, and a bigint above that.
export function scalar(v: Cell, q: Query, col: string): number | bigint | string | Uint8Array {
  const n = numberIfSafe(v)
  if (typeof n === 'number' || typeof n === 'bigint' || typeof n === 'string' || n instanceof Uint8Array) return n
  throw decodeError(q, col, 'a value', v)
}

// A Postgres void (`SELECT pg_notify(..)`): the server's empty text, read as null whatever it holds. `nilOrNull` is the same read: a column of this type has no other value.
export function nil(_v: Cell, _q: Query, _col: string): null {
  return null
}

export function nilOrNull(_v: Cell, _q: Query, _col: string): null {
  return null
}

export function intOrNull(v: Cell, q: Query, col: string): number | null {
  return v === null ? null : int(v, q, col)
}

export function realOrNull(v: Cell, q: Query, col: string): number | null {
  return v === null ? null : real(v, q, col)
}

export function textOrNull(v: Cell, q: Query, col: string): string | null {
  return v === null ? null : text(v, q, col)
}

export function blobOrNull(v: Cell, q: Query, col: string): Uint8Array | null {
  return v === null ? null : blob(v, q, col)
}

export function labelOrNull<T extends string | number>(v: Cell, q: Query, col: string, labels: readonly T[]): T | null {
  return v === null ? null : label(v, q, col, labels)
}

export function scalarOrNull(v: Cell, q: Query, col: string): number | bigint | string | Uint8Array | null {
  return v === null ? null : scalar(v, q, col)
}

// The read or bind of a column or parameter that the mapper could not type (the statement has a Problem, so a build stops; this guards a run that skipped the check).
export function unreadable(q: Query, what: string): never {
  throw new SqlDecodeError(q.name + ': ' + what + ': the mapper found no type for it')
}
