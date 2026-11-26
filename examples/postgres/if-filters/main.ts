// /*if :p*/ AND ... /*end*/ is one whole AND term of a WHERE that the call adds only when p is given. The WHERE starts with `1 = 1`, so that every
// part has a term before it to follow (the build asks for it). A filter's parameter is never null: gate allows NULL, but `gate?` has no null, and a
// column of the right type gives the parameter its type (max_seats is a number, as seats is an integer). Each call picks its own SQL (and its own
// prepared-statement name); the flight with no gate prints gate as null.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { findFlights } from './src/find-flights.sql'
import { addFlight } from './src/seed.sql'

export async function program(db: PgDb): Promise<string[]> {
  await addFlight(db, { number: 'KX101', origin: 'AMS', destination: 'LIS', seats: 180, gate: 'B4' })
  await addFlight(db, { number: 'KX102', origin: 'LIS', destination: 'AMS', seats: 180, gate: 'B4' })
  await addFlight(db, { number: 'KX230', origin: 'AMS', destination: 'KEF', seats: 96, gate: null })
  await addFlight(db, { number: 'KX305', origin: 'KEF', destination: 'LIS', seats: 120, gate: 'A1' })
  return [
    JSON.stringify(await findFlights(db, {})),
    JSON.stringify(await findFlights(db, { origin: 'AMS', max_seats: 100 })),
    JSON.stringify(await findFlights(db, { max_seats: 200, gate: 'B4' })),
  ]
}
