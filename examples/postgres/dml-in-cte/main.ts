// A data-changing statement inside a CTE: `WITH booked AS (INSERT ... RETURNING ...) SELECT ...` writes a booking and reads it back joined to its flight in
// one statement. The statement changes data, so it gives rows (-- @one is refused: the change is made before a second row shows). Postgres describes a DML
// CTE's columns with no table behind them, so the mapper works out the type of the RETURNING items itself, from the target table: id is a number and seat is `string | null`
// (bookings.seat allows NULL), the same as in a plain SELECT.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { book } from './src/book.sql'
import { addFlight } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export async function program(db: PgDb): Promise<string[]> {
  await addFlight(db, { number: 'KX101', destination: 'LIS' })
  await addFlight(db, { number: 'KX230', destination: 'KEF' })
  return [
    show(await book(db, { flight: 'KX101', passenger: 'Ana' })),
    show(await book(db, { flight: 'KX230', passenger: 'Bo' })),
  ]
}
