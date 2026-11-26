// Several statements in one file: each `-- @name x` line starts a statement, and the build makes one function of it (src/airports.sql gives cities,
// firstByCode and addAirport). A statement with no result annotation gives rows (@many); an INSERT with no RETURNING gives its change count (@exec).
// Postgres functions are asynchronous, so each call is awaited.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { addAirport, cities, firstByCode } from './src/airports.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export async function program(db: PgDb): Promise<string[]> {
  const added = [
    await addAirport(db, { code: 'LIS', city: 'Lisbon' }),
    await addAirport(db, { code: 'AMS', city: 'Amsterdam' }),
  ]
  return [show(added.map((r) => r.changes)), show(await cities(db, {})), show(await firstByCode(db, {}))]
}
