// The project option "types": { "int8": "number" } (in tsconfig.json) makes every Postgres int8 a number: the column, the parameter and count(*). The
// read proves it: a value above 2^53 would round, so the read throws instead (the third flight). A project that can hold such values keeps the default,
// bigint (see int8-bigint).
import type { PgDb } from '@exprtlabs/hyper-sql'
import { countFlights } from './src/count-flights.sql'
import { flightsOver } from './src/flights-over.sql'
import { addFarFlight, addFlight } from './src/seed.sql'

async function attempt(f: () => Promise<unknown>): Promise<string> {
  try {
    return JSON.stringify(await f())
  } catch (e) {
    return e instanceof Error ? e.message : 'thrown'
  }
}

export async function program(db: PgDb): Promise<string[]> {
  await addFlight(db, { number: 'KX101', distanceMm: 1900000000 })
  await addFlight(db, { number: 'KX230', distanceMm: 3400000000 })
  const out = [await attempt(() => flightsOver(db, { min: 3000000000 })), await attempt(() => countFlights(db, {}))]
  await addFarFlight(db, {})
  out.push(await attempt(() => flightsOver(db, { min: 3000000000 })))
  return out
}
