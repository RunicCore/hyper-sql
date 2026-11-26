// INSERT ... RETURNING gives rows: with no result annotation the function returns an array of rows typed from the RETURNING list. The id is made by the
// database (an identity column) and `seats` by its DEFAULT, so the row holds what was stored, where a plain INSERT would give only { changes }.
// Postgres gives the array as a promise.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { addFlight } from './src/add-flight.sql'

export async function program(db: PgDb): Promise<string[]> {
  return [
    JSON.stringify(await addFlight(db, { number: 'KX101', destination: 'LIS' })),
    JSON.stringify(await addFlight(db, { number: 'KX230', destination: 'KEF' })),
  ]
}
