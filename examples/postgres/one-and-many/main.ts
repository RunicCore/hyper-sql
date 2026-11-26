// The result annotation says how many rows a statement gives. `-- @one` gives a row or undefined (airportByCode); `-- @many` gives an array, empty
// when nothing matches (flightsFrom). Postgres gives each as a promise.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { airportByCode } from './src/airport-by-code.sql'
import { flightsFrom } from './src/flights-from.sql'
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
  return [
    show(await airportByCode(db, { code: 'AMS' })),
    show(await airportByCode(db, { code: 'XXX' })),
    show(await flightsFrom(db, { origin: 'AMS' })),
    show(await flightsFrom(db, { origin: 'KEF' })),
  ]
}
