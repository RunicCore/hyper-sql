// A LEFT JOIN makes the columns of its right side nullable: f.number is NOT NULL in flights, but string | null in the row of airportsWithDepartures,
// because an airport with no departing flight has no right side. The last row below prints number as null.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { airportsWithDepartures } from './src/airports-with-departures.sql'
import { addAirport, addFlight } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export async function program(db: PgDb): Promise<string[]> {
  await addAirport(db, { code: 'AMS', city: 'Amsterdam' })
  await addAirport(db, { code: 'KEF', city: 'Reykjavik' })
  await addAirport(db, { code: 'LIS', city: 'Lisbon' })
  await addFlight(db, { number: 'KX101', origin: 'AMS', destination: 'LIS', seats: 180 })
  await addFlight(db, { number: 'KX230', origin: 'AMS', destination: 'KEF', seats: 96 })
  await addFlight(db, { number: 'KX305', origin: 'KEF', destination: 'LIS', seats: 120 })
  return (await airportsWithDepartures(db, {})).map(show)
}
