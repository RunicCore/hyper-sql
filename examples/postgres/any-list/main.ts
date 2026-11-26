// Postgres takes an array parameter, so a list is `col = ANY(:list)`. The mapper takes the type of the list from the column: string[] for the text column number,
// number[] for the integer column seats. The adapter binds it once, as one array literal; an empty list gives no rows.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { flightsByNumbers } from './src/flights-by-numbers.sql'
import { flightsBySeats } from './src/flights-by-seats.sql'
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
    show(await flightsByNumbers(db, { numbers: ['KX230', 'KX101', 'KX999'] })),
    show(await flightsBySeats(db, { seats: [180, 96] })),
    show(await flightsByNumbers(db, { numbers: [] })),
  ]
}
