// The type map (spec #dialects): a database type name to the TS type its values have. The project option `types` picks
// the TS type of Postgres int8 and of timestamp and timestamptz; the lock gives the labels of each enum and the element of each
// array; every other entry is fixed. Pure.
import { assertNever } from '../never.ts'
import { pgTypeNamed } from '../pg-types.ts'
import type { Dialect } from './dialect.ts'
import type { LockType } from './lock.ts'
import { quote } from './tsquote.ts'

// The project option `types`, with its defaults filled in: int8 is bigint and timestamps are the server's text.
export interface TypeOptions {
  readonly int8: 'bigint' | 'number'
  readonly timestamp: 'string' | 'Date'
}

export const DEFAULT_TYPES: TypeOptions = { int8: 'bigint', timestamp: 'string' }

// What the map reads: the options, and the enums and arrays of the lock by pg_type name (none for SQLite).
export interface TypeMap extends TypeOptions {
  readonly dbTypes: ReadonlyMap<string, LockType>
}

export const NO_DB_TYPES: ReadonlyMap<string, LockType> = new Map<string, LockType>()

export function typeMapOf(options: TypeOptions, dbTypes: ReadonlyMap<string, LockType>): TypeMap {
  return { int8: options.int8, timestamp: options.timestamp, dbTypes }
}

// SQLite's own names; any other declared type maps by its affinity (https://www.sqlite.org/datatype3.html, 3.1).
const SQLITE_ANY = 'number | bigint | string | Uint8Array'

// What a SQLite column holds, by the type name that its declaration gives: it picks the TS type and the typed read.
export const SQLITE_KINDS = ['int', 'real', 'text', 'blob', 'scalar'] as const
export type SqliteKind = (typeof SQLITE_KINDS)[number]

export function sqliteKind(type: string): SqliteKind {
  const t = type.toLowerCase()
  if (t === 'any' || t === '') return 'scalar' // an expression of a view has no declared type: any value, which an annotation types (tsOfDbType gives none)
  if (t.includes('int')) return 'int'
  if (t.includes('char') || t.includes('clob') || t.includes('text')) return 'text'
  if (t.includes('blob')) return 'blob'
  if (t.includes('date') || t.includes('time') || t.includes('stamp')) return 'text' // not STRICT: dates are written as text
  return 'real' // REAL and NUMERIC affinity
}

// The TS type of a SQLite kind, and the kind of a TS type that a rule gave (undefined for a type that no column has).
export function tsOfSqliteKind(kind: SqliteKind): string {
  switch (kind) {
    case 'int': case 'real': return 'number'
    case 'text': return 'string'
    case 'blob': return 'Uint8Array'
    case 'scalar': return SQLITE_ANY
    default: return assertNever(kind)
  }
}

export function sqliteKindOfTs(text: string): SqliteKind | undefined {
  return text === 'number' ? 'real' : text === 'string' ? 'text' : text === 'Uint8Array' ? 'blob' : text === SQLITE_ANY ? 'scalar' : undefined
}

// What merge_action() of a Postgres MERGE ... RETURNING gives: one of three words, so it reads as an enum of them (reads.ts).
export const MERGE_ACTIONS: readonly string[] = ['INSERT', 'UPDATE', 'DELETE']
export const MERGE_ACTION_TS = MERGE_ACTIONS.map(quote).join(' | ')

// An enum is the union of its labels; an array is an array of its element or NULL (Postgres arrays hold NULL). An array of an array
// is no Postgres type, so the lock that names one gives no type.
function tsOfLockType(types: TypeMap, t: LockType): string | undefined {
  switch (t.kind) {
    case 'enum': return t.labels.length === 0 ? 'never' : t.labels.map(quote).join(' | ')
    case 'array': {
      if (types.dbTypes.get(t.element)?.kind === 'array') return undefined
      const element = tsOfDbType('postgres', types, t.element)
      return element === undefined ? undefined : '(' + element + ' | null)[]'
    }
    default: return assertNever(t)
  }
}

// The TS type of a database type, or undefined for a Postgres type the map does not know and for a SQLite column with no declared type.
export function tsOfDbType(dialect: Dialect, types: TypeMap, type: string): string | undefined {
  if (dialect === 'sqlite') return type === '' ? undefined : tsOfSqliteKind(sqliteKind(type))
  const listed = types.dbTypes.get(type)
  if (listed !== undefined) return tsOfLockType(types, listed)
  const known = pgTypeNamed(type)
  if (known === undefined) return undefined
  switch (known.ts) {
    case 'int8': return types.int8
    case 'timestamp': return types.timestamp
    case 'number': case 'string': case 'boolean': case 'unknown': case 'null': return known.ts
    default: return assertNever(known.ts)
  }
}

// What a Postgres type decides in a read besides its TS type (reads.ts): an enum reads as its labels, and int8 under the option
// `types` as a number is the server's text that the int8 conversion reads, where every other number is already a number.
export type DbRead =
  | { readonly kind: 'enum'; readonly labels: readonly string[] }
  | { readonly kind: 'int8' }

// The part of the read that the database type decides, or undefined when the TS type alone decides it.
export function dbReadOf(types: TypeMap, db: string | undefined): DbRead | undefined {
  if (db === undefined) return undefined
  const listed = types.dbTypes.get(db)
  if (listed?.kind === 'enum') return { kind: 'enum', labels: listed.labels }
  return pgTypeNamed(db)?.ts === 'int8' ? { kind: 'int8' } : undefined
}

// The database type of the elements of a Postgres array type, or undefined when the type is no array (the lock lists each array type with its element).
export function arrayElementOf(types: TypeMap, db: string | undefined): string | undefined {
  const listed = db === undefined ? undefined : types.dbTypes.get(db)
  return listed?.kind === 'array' ? listed.element : undefined
}

// The TS types that an annotation may declare over a database type besides the type itself (spec #runtime, `Fits` (2) to (4) and (6)):
// Postgres int8 as number and timestamp and timestamptz as Date, SQLite INTEGER as boolean or bigint, a Postgres array as an array with no
// NULL in it (`T[]`). Each has its read and its bind (reads.ts). (5), JSON as any type, needs no entry: its base type is
// `unknown`. '' when there is none.
export function conversionsOf(dialect: Dialect, types: TypeMap, dbType: string | undefined): string {
  if (dbType === undefined) return ''
  const t = dbType.toLowerCase()
  if (dialect === 'sqlite') return t.includes('int') ? 'boolean | bigint' : ''
  const arrayElement = arrayElementOf(types, dbType)
  if (arrayElement !== undefined) {
    const element = tsOfDbType(dialect, types, arrayElement)
    return element === undefined ? '' : (element.includes(' ') ? '(' + element + ')' : element) + '[]'
  }
  const ts = pgTypeNamed(t)?.ts
  if (ts === 'int8') return 'number'
  return ts === 'timestamp' ? 'Date' : ''
}

// Whether a column of this database type may carry the check form of a `-- @type` annotation, which reads JSON text (spec #runtime): a
// SQLite TEXT column, a Postgres json or jsonb column.
export function holdsJson(dialect: Dialect, dbType: string): boolean {
  if (dialect === 'sqlite') return sqliteKind(dbType) === 'text'
  const t = dbType.toLowerCase()
  return t === 'json' || t === 'jsonb'
}

// The TS type of count(*) and the ranks: int8 for Postgres, a plain number for SQLite.
export function integerType(dialect: Dialect, types: TypeOptions): string {
  return dialect === 'postgres' ? types.int8 : 'number'
}
