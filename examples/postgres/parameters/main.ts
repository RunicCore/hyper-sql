// Parameters are written :name in the SQL and passed by name in an object. The mapper takes the type of each one from the column that it meets (min and max
// are numbers, as seats is an integer). A name that the SQL uses twice is one property (:airport in flights-at.sql). Here it meets two columns, and each
// column is its own type, so the build says "parameter airport: its uses give different types; add -- @param airport: <type>" and the
// `-- @param airport: string` annotation settles it.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { flightsAt } from './src/flights-at.sql'
import { flightsBetween } from './src/flights-between.sql'
import { addAirport, addFlight } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export async function program(db: PgDb): Promise<string[]> {
  await addAirport(db, { code: 'AMS', city: 'Amsterdam' })
  await addAirport(db, { code: 'KEF', city: 'Reykjavik' })
  await addAirport(db, { code: 'LIS', city: 'Lisbon' })
  await addFlight(db, { number: 'KX101', origin: 'AMS', destination: 'LIS', seats: 180 })
  await addFlight(db, { number: 'KX102', origin: 'LIS', destination: 'AMS', seats: 180 })
  await addFlight(db, { number: 'KX230', origin: 'AMS', destination: 'KEF', seats: 96 })
  await addFlight(db, { number: 'KX305', origin: 'KEF', destination: 'LIS', seats: 120 })
  return [
    show(await flightsBetween(db, { min: 100, max: 150 })),
    show(await flightsAt(db, { airport: 'LIS' })),
    show(await flightsAt(db, { airport: 'KEF' })),
  ]
}
