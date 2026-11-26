// An aggregate with no GROUP BY gives one row also on an empty table: count is 0, but sum and max are null, so total_seats and top_seats are number | null.
// Postgres gives count and sum the type bigint, and `-- @col` annotations make them number (the run-time check proves each value is a safe integer); max stays an int4.
// The first line is the empty table, the second the same statement after two flights are added.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { flightStats } from './src/flight-stats.sql'
import { addAirport, addFlight } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export async function program(db: PgDb): Promise<string[]> {
  await addAirport(db, { code: 'AMS', city: 'Amsterdam' })
  await addAirport(db, { code: 'KEF', city: 'Reykjavik' })
  await addAirport(db, { code: 'LIS', city: 'Lisbon' })
  const empty = show(await flightStats(db, {}))
  await addFlight(db, { number: 'KX101', origin: 'AMS', destination: 'LIS', seats: 180 })
  await addFlight(db, { number: 'KX230', origin: 'AMS', destination: 'KEF', seats: 96 })
  return [empty, show(await flightStats(db, {}))]
}
