// coalesce with a NOT NULL last argument is NOT NULL: delay_minutes is number | null, `delay` (coalesce(delay_minutes, 0)) is number.
// The row for the flight with no delay shows the null column next to the filled one.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { delays } from './src/delays.sql'
import { addAirport, addFlight } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export async function program(db: PgDb): Promise<string[]> {
  await addAirport(db, { code: 'AMS', city: 'Amsterdam' })
  await addAirport(db, { code: 'KEF', city: 'Reykjavik' })
  await addAirport(db, { code: 'LIS', city: 'Lisbon' })
  await addFlight(db, { number: 'KX101', origin: 'AMS', destination: 'LIS', seats: 180, delayMinutes: 15 })
  await addFlight(db, { number: 'KX230', origin: 'AMS', destination: 'KEF', seats: 96, delayMinutes: null })
  return (await delays(db, {})).map(show)
}
