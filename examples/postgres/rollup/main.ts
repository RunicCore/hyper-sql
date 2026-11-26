// GROUP BY ROLLUP adds a subtotal row where the grouped column is NULL, so `destination` is string | null though flights.destination is NOT NULL.
// grouping(destination) is 1 on that total row and 0 on the others, which tells it apart from a real destination. The last row below is the total.
// The total row's sum is null when the table is empty (ROLLUP still gives that row), so `seats` is number | null; the annotations make sum (bigint) a number and grouping() (never null) a plain number.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { seatsByDestination } from './src/seats-by-destination.sql'
import { addAirport, addFlight } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export async function program(db: PgDb): Promise<string[]> {
  await addAirport(db, { code: 'AMS', city: 'Amsterdam' })
  await addAirport(db, { code: 'KEF', city: 'Reykjavik' })
  await addAirport(db, { code: 'LIS', city: 'Lisbon' })
  await addFlight(db, { number: 'KX101', origin: 'AMS', destination: 'LIS', seats: 180 })
  await addFlight(db, { number: 'KX102', origin: 'KEF', destination: 'LIS', seats: 120 })
  await addFlight(db, { number: 'KX230', origin: 'AMS', destination: 'KEF', seats: 96 })
  return (await seatsByDestination(db, {})).map(show)
}
