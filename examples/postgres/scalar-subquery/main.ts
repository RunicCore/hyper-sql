// A scalar subquery in the select list: max over no rows is null, so `biggest` can be null. Postgres gives the expression the type int4 but gives it no column of
// origin, and the build sees the aggregate with no GROUP BY inside the subquery, so `biggest` is number | null with no annotation. The flight with no booking prints null.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { biggestBookings } from './src/biggest-bookings.sql'
import { addAirport, addBooking, addFlight } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export async function program(db: PgDb): Promise<string[]> {
  await addAirport(db, { code: 'AMS', city: 'Amsterdam' })
  await addAirport(db, { code: 'KEF', city: 'Reykjavik' })
  await addAirport(db, { code: 'LIS', city: 'Lisbon' })
  await addFlight(db, { number: 'KX101', origin: 'AMS', destination: 'LIS', seats: 180 })
  await addFlight(db, { number: 'KX230', origin: 'AMS', destination: 'KEF', seats: 96 })
  await addBooking(db, { flight: 'KX101', passengers: 2 })
  await addBooking(db, { flight: 'KX101', passengers: 3 })
  return (await biggestBookings(db, {})).map(show)
}
