// Reading what SQLite gives back, with the types checked once here: a row is an array of cells (the adapter's layout), a
// cell is read as the type that its query promises, and a cell of another type is a bug in the query, so it throws. Pure.
import type { SqliteDatabase } from '../host.ts'
import type { SqlOutput, SqlValue } from '../runtime/types.ts'

export type Row = readonly SqlOutput[]

// The rows of `sql` with `params` bound.
export function rowsOf(db: SqliteDatabase, sql: string, params: readonly SqlValue[]): readonly Row[] {
  const statement = db.prepare(sql)
  statement.setReturnArrays(true)
  return statement.all(...params).map((row) => {
    if (!Array.isArray(row)) throw new Error('SQLite gave a row with names after setReturnArrays: ' + sql)
    return row
  })
}

export function text(row: Row, i: number): string {
  const cell = row[i]
  if (typeof cell !== 'string') throw new Error('cell ' + String(i) + ' is not text')
  return cell
}

// A text cell, or undefined for NULL.
export function textOrNull(row: Row, i: number): string | undefined {
  return row[i] === null ? undefined : text(row, i)
}

export function integer(row: Row, i: number): number {
  const cell = row[i]
  if (typeof cell === 'number') return cell
  if (typeof cell === 'bigint') return Number(cell)
  throw new Error('cell ' + String(i) + ' is not an integer')
}
