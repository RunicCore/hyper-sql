// A CTE behind an outer join: `booked` lists the flights that have a booking, and the LEFT JOIN gives a flight with no booking no `booked` row. The column
// keeps its type through the CTE and the join alone makes it nullable (string | null), with no annotation; the flight with no booking prints booked_flight as null.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { bookedFlights } from './src/booked-flights.sql'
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
  return (await bookedFlights(db, {})).map(show)
}
