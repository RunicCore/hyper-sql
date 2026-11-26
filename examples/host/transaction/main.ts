// A transaction: `db.transaction(async (tx) => ...)` sends BEGIN, gives its body `tx` (a handle of the same type, so the generated functions take it), and
// sends COMMIT when the body returns. When the body throws, it sends ROLLBACK and throws the same error. The counts show it: Ben's booking is
// visible inside its own transaction (2) and gone after the throw (1).
import type { PgDb } from '@exprtlabs/hyper-sql'
import { addBooking, addFlight, countBookings } from './src/bookings.sql'

async function count(db: PgDb): Promise<string> {
  const row = await countBookings(db, {})
  return row === undefined ? 'undefined' : String(row.n)
}

export async function program(db: PgDb): Promise<string[]> {
  await addFlight(db, { number: 'KX101', seats: 180 })
  const out = ['before: ' + await count(db)]
  const changes = await db.transaction(async (tx) => (await addBooking(tx, { id: 1, flight: 'KX101', passenger: 'Ana' })).changes)
  out.push('committed ' + String(changes) + ' row, count: ' + await count(db))
  try {
    await db.transaction(async (tx) => {
      await addBooking(tx, { id: 2, flight: 'KX101', passenger: 'Ben' })
      out.push('inside: ' + await count(tx))
      throw new Error('no seat left')
    })
  } catch (e) {
    out.push('threw: ' + (e instanceof Error ? e.message : 'unexpected error'))
  }
  out.push('after the throw: ' + await count(db))
  return out
}
