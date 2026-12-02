// Columnar batch decoding for analytics queries: decodes `SqlOutput[][]` rows directly into typed-array columns
// (`Float64Array`, `Float32Array`, `Int32Array`, `Uint32Array`, `Uint8Array`, `BigInt64Array`, `string[]`) matching
// `@hyperts/threads` `Table` column layout (`f64`, `f32`, `i32`, `u32`, `u8`, `i64`, `bool`, `str`) without per-row object allocations.
import { assertNever } from '../never.ts'
import { bigint, bool } from './convert.ts'
import { decodeError, int, real, text } from './decode.ts'
import type { Cell, Query, SqlOutput } from './types.ts'

export type ColumnKind = 'f64' | 'f32' | 'i32' | 'u32' | 'u8' | 'i64' | 'bool' | 'str'

export interface ColumnSpec {
  readonly name: string
  readonly kind: ColumnKind
  readonly nullable?: boolean
}

export type DecodedColumn =
  | { readonly name: string; readonly kind: 'f64'; readonly data: Float64Array; readonly nulls: Uint8Array | undefined }
  | { readonly name: string; readonly kind: 'f32'; readonly data: Float32Array; readonly nulls: Uint8Array | undefined }
  | { readonly name: string; readonly kind: 'i32'; readonly data: Int32Array; readonly nulls: Uint8Array | undefined }
  | { readonly name: string; readonly kind: 'u32'; readonly data: Uint32Array; readonly nulls: Uint8Array | undefined }
  | { readonly name: string; readonly kind: 'u8'; readonly data: Uint8Array; readonly nulls: Uint8Array | undefined }
  | { readonly name: string; readonly kind: 'i64'; readonly data: BigInt64Array; readonly nulls: Uint8Array | undefined }
  | { readonly name: string; readonly kind: 'bool'; readonly data: Uint8Array; readonly nulls: Uint8Array | undefined }
  | { readonly name: string; readonly kind: 'str'; readonly data: string[]; readonly nulls: Uint8Array | undefined }

export interface ColumnBatch {
  readonly length: number
  readonly columns: readonly DecodedColumn[]
}

const DEFAULT_QUERY: Query = { name: 'decodeColumns', text: '', writes: false }
const I32_MIN = -2147483648
const I32_MAX = 2147483647
const U32_MAX = 4294967295
const U8_MAX = 255
const I64_MIN = -9223372036854775808n
const I64_MAX = 9223372036854775807n

function readI64(cell: Cell, q: Query, name: string): bigint {
  let v: bigint
  if (typeof cell === 'bigint') v = cell
  else if (typeof cell === 'number' && Number.isSafeInteger(cell)) v = BigInt(cell)
  else if (typeof cell === 'string') v = bigint(cell, q, name)
  else throw decodeError(q, name, 'a 64-bit integer', cell)
  if (v < I64_MIN || v > I64_MAX) throw decodeError(q, name, 'a signed 64-bit integer', cell)
  return v
}

function readRangedInt(cell: Cell, q: Query, name: string, min: number, max: number, want: string): number {
  const v = int(cell, q, name)
  if (v < min || v > max) throw decodeError(q, name, want, cell)
  return v
}

function decodeColumn(rows: readonly (readonly SqlOutput[])[], colIndex: number, spec: ColumnSpec, q: Query): DecodedColumn {
  const n = rows.length
  const nulls = spec.nullable === true ? new Uint8Array(n) : undefined
  const name = spec.name
  switch (spec.kind) {
    case 'f64': {
      const data = new Float64Array(n)
      for (let i = 0; i < n; i++) {
        const cell = rows[i]?.[colIndex]
        if (cell === null && nulls !== undefined) { nulls[i] = 1; continue }
        data[i] = real(cell, q, name)
      }
      return { name, kind: 'f64', data, nulls }
    }
    case 'f32': {
      const data = new Float32Array(n)
      for (let i = 0; i < n; i++) {
        const cell = rows[i]?.[colIndex]
        if (cell === null && nulls !== undefined) { nulls[i] = 1; continue }
        data[i] = real(cell, q, name)
      }
      return { name, kind: 'f32', data, nulls }
    }
    case 'i32': {
      const data = new Int32Array(n)
      for (let i = 0; i < n; i++) {
        const cell = rows[i]?.[colIndex]
        if (cell === null && nulls !== undefined) { nulls[i] = 1; continue }
        data[i] = readRangedInt(cell, q, name, I32_MIN, I32_MAX, 'a 32-bit signed integer')
      }
      return { name, kind: 'i32', data, nulls }
    }
    case 'u32': {
      const data = new Uint32Array(n)
      for (let i = 0; i < n; i++) {
        const cell = rows[i]?.[colIndex]
        if (cell === null && nulls !== undefined) { nulls[i] = 1; continue }
        data[i] = readRangedInt(cell, q, name, 0, U32_MAX, 'a 32-bit unsigned integer')
      }
      return { name, kind: 'u32', data, nulls }
    }
    case 'u8': {
      const data = new Uint8Array(n)
      for (let i = 0; i < n; i++) {
        const cell = rows[i]?.[colIndex]
        if (cell === null && nulls !== undefined) { nulls[i] = 1; continue }
        data[i] = readRangedInt(cell, q, name, 0, U8_MAX, 'an 8-bit unsigned integer')
      }
      return { name, kind: 'u8', data, nulls }
    }
    case 'i64': {
      const data = new BigInt64Array(n)
      for (let i = 0; i < n; i++) {
        const cell = rows[i]?.[colIndex]
        if (cell === null && nulls !== undefined) { nulls[i] = 1; continue }
        data[i] = readI64(cell, q, name)
      }
      return { name, kind: 'i64', data, nulls }
    }
    case 'bool': {
      const data = new Uint8Array(n)
      for (let i = 0; i < n; i++) {
        const cell = rows[i]?.[colIndex]
        if (cell === null && nulls !== undefined) { nulls[i] = 1; continue }
        data[i] = bool(cell, q, name) ? 1 : 0
      }
      return { name, kind: 'bool', data, nulls }
    }
    case 'str': {
      const data: string[] = new Array<string>(n)
      for (let i = 0; i < n; i++) {
        const cell = rows[i]?.[colIndex]
        if (cell === null && nulls !== undefined) { nulls[i] = 1; data[i] = ''; continue }
        data[i] = text(cell, q, name)
      }
      return { name, kind: 'str', data, nulls }
    }
    default: return assertNever(spec.kind)
  }
}

export function decodeColumns(rows: readonly (readonly SqlOutput[])[], specs: readonly ColumnSpec[], q: Query = DEFAULT_QUERY): ColumnBatch {
  const columns: DecodedColumn[] = []
  for (let c = 0; c < specs.length; c++) {
    const spec = specs[c]
    if (spec !== undefined) columns.push(decodeColumn(rows, c, spec, q))
  }
  return { length: rows.length, columns }
}
