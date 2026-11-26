// The Postgres types that the package knows by name (spec #dialects, #runtime): one table of the type's OID (the run time's
// type parser asks by OID), its name (the mapper and the lock say it by name), the TS type of its values and the cell that the
// parser gives the reads. The mapper and the run time both import this file and nothing else of each other, so a type cannot be
// added to one side only. Pure.
import { assertNever } from './never.ts'

// The cell that the adapter's parser gives the reads for a type: a number (int2, int4, float4, float8), 0 or 1 (bool), or the
// server's text for every other type, so int8, numeric, the dates and JSON reach the reads as the server wrote them.
export type PgCell = 'number' | 'bool' | 'text'

// The TS type of a type's values: a fixed one, or `int8` and `timestamp`, which the project option `types` picks. `null` is `void` (a function that returns nothing, as pg_notify does): its read gives null.
export type PgTs = 'number' | 'string' | 'boolean' | 'unknown' | 'null' | 'int8' | 'timestamp'

export interface PgType {
  readonly oid: number
  readonly name: string
  readonly ts: PgTs
  readonly cell: PgCell
}

export const PG_TYPES: readonly PgType[] = [
  { oid: 21, name: 'int2', ts: 'number', cell: 'number' },
  { oid: 23, name: 'int4', ts: 'number', cell: 'number' },
  { oid: 700, name: 'float4', ts: 'number', cell: 'number' },
  { oid: 701, name: 'float8', ts: 'number', cell: 'number' },
  { oid: 20, name: 'int8', ts: 'int8', cell: 'text' },
  { oid: 1700, name: 'numeric', ts: 'string', cell: 'text' },
  { oid: 16, name: 'bool', ts: 'boolean', cell: 'bool' },
  { oid: 25, name: 'text', ts: 'string', cell: 'text' },
  { oid: 1043, name: 'varchar', ts: 'string', cell: 'text' },
  { oid: 1042, name: 'bpchar', ts: 'string', cell: 'text' },
  { oid: 2950, name: 'uuid', ts: 'string', cell: 'text' },
  { oid: 1082, name: 'date', ts: 'string', cell: 'text' }, // the server's text
  { oid: 1083, name: 'time', ts: 'string', cell: 'text' },
  { oid: 1266, name: 'timetz', ts: 'string', cell: 'text' },
  { oid: 1114, name: 'timestamp', ts: 'timestamp', cell: 'text' },
  { oid: 1184, name: 'timestamptz', ts: 'timestamp', cell: 'text' },
  { oid: 114, name: 'json', ts: 'unknown', cell: 'text' },
  { oid: 3802, name: 'jsonb', ts: 'unknown', cell: 'text' },
  { oid: 1186, name: 'interval', ts: 'string', cell: 'text' },
  { oid: 869, name: 'inet', ts: 'string', cell: 'text' },
  { oid: 650, name: 'cidr', ts: 'string', cell: 'text' },
  { oid: 829, name: 'macaddr', ts: 'string', cell: 'text' },
  { oid: 774, name: 'macaddr8', ts: 'string', cell: 'text' },
  { oid: 790, name: 'money', ts: 'string', cell: 'text' },
  { oid: 142, name: 'xml', ts: 'string', cell: 'text' },
  { oid: 3614, name: 'tsvector', ts: 'string', cell: 'text' },
  { oid: 3615, name: 'tsquery', ts: 'string', cell: 'text' },
  { oid: 1560, name: 'bit', ts: 'string', cell: 'text' },
  { oid: 1562, name: 'varbit', ts: 'string', cell: 'text' },
  { oid: 19, name: 'name', ts: 'string', cell: 'text' },
  { oid: 26, name: 'oid', ts: 'string', cell: 'text' },
  { oid: 18, name: 'char', ts: 'string', cell: 'text' }, // the one-byte "char", not char(n) (bpchar)
  { oid: 2278, name: 'void', ts: 'null', cell: 'text' },
]

function asText(text: string): string {
  return text
}

function asNumber(text: string): number {
  return Number(text)
}

function asBool(text: string): number {
  return text === 't' ? 1 : 0
}

// The function that turns the server's text of a value into its cell: the type parser of the adapter, and the read of each element of an array.
export function cellParser(cell: PgCell): (text: string) => number | string {
  switch (cell) {
    case 'number': return asNumber
    case 'bool': return asBool
    case 'text': return asText
    default: return assertNever(cell)
  }
}

// The cell for the type with this OID: text for a type that the table does not list.
export function cellOfOid(oid: number): PgCell {
  return PG_TYPES.find((t) => t.oid === oid)?.cell ?? 'text'
}

// The type of this name (any case), or undefined for a type that the table does not list.
export function pgTypeNamed(name: string): PgType | undefined {
  const lower = name.toLowerCase()
  return PG_TYPES.find((t) => t.name === lower)
}

// The name of the Postgres type of a count, the ranks and a large integer literal.
export const PG_INT8 = 'int8'
