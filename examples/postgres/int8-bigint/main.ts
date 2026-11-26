// By default a Postgres bigint (int8) is a TS bigint, in a column, in a parameter and in count(*): it is read from the server's text, so a value above
// 2^53 keeps every digit. A bigint is not a number, so `min` takes 3000000000n, and the caller converts on purpose. (A project that wants number sets
// "types": { "int8": "number" }: see int8-number.)
import type { PgDb } from '@exprtlabs/hyper-sql'
import { countFlights } from './src/count-flights.sql'
import { flightsOver } from './src/flights-over.sql'
import { addFlight } from './src/seed.sql'

// JSON text with each bigint as the string "<digits>n" (JSON.stringify refuses a bigint).
function show(v: unknown): string {
  if (v === undefined) return 'undefined'
  if (typeof v === 'bigint') return JSON.stringify(v.toString() + 'n')
  if (Array.isArray(v)) return '[' + v.map((x: unknown) => show(x)).join(',') + ']'
  if (typeof v === 'object' && v !== null) return '{' + Object.entries(v).map(([k, x]) => JSON.stringify(k) + ':' + show(x)).join(',') + '}'
  return JSON.stringify(v)
}

export async function program(db: PgDb): Promise<string[]> {
  await addFlight(db, { number: 'KX101', distanceMm: 1900000000n })
  await addFlight(db, { number: 'KX230', distanceMm: 3400000000n })
  await addFlight(db, { number: 'KX777', distanceMm: 9007199254740993n })
  return [
    show(await flightsOver(db, { min: 3000000000n })),
    show(await countFlights(db, {})),
  ]
}
