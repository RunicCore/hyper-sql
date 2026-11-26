// An INSERT with optional columns: a column and its value are two parts with one name, each one item with its comma in front. A NOT NULL column with no
// DEFAULT cannot be optional (a part for destination gets "column destination is NOT NULL and has no default, so it cannot be left out"); seats and status
// have one in schema.sql, so leaving them out stores the default, and the RETURNING list shows what was stored.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { addFlight } from './src/add-flight.sql'

export async function program(db: PgDb): Promise<string[]> {
  return [
    JSON.stringify(await addFlight(db, { number: 'KX101', destination: 'LIS' })),
    JSON.stringify(await addFlight(db, { number: 'KX102', destination: 'AMS', seats: 96 })),
    JSON.stringify(await addFlight(db, { number: 'KX230', destination: 'KEF', seats: 120, status: 'delayed' })),
  ]
}
