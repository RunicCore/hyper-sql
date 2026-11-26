// The Node host over a real driver: the runner gives this folder a pg 8 client (`pg.Client`; PG_DRIVER_OF in scripts/examples.js names the folder), and the handle is
// postgres(client). The adapter hands pg its own type parsers, so what the driver reads is what the build typed: an int8 (the id, the count) is a bigint, a numeric
// (price) keeps the server's text with its two decimals, and a date is the server's text, not a Date. A bigint prints as its digits and an n.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { addFlight, countFlights, flightByNumber } from './src/flights.sql'

// JSON text with each bigint as the string "<digits>n" (JSON.stringify refuses a bigint).
function show(v: unknown): string {
  if (v === undefined) return 'undefined'
  if (typeof v === 'bigint') return JSON.stringify(v.toString() + 'n')
  if (typeof v === 'object' && v !== null) return '{' + Object.entries(v).map(([k, x]) => JSON.stringify(k) + ':' + show(x)).join(',') + '}'
  return JSON.stringify(v)
}

export async function program(db: PgDb): Promise<string[]> {
  const added = await addFlight(db, { number: 'KX101', price: '199.50', departs: '2026-03-14' })
  await addFlight(db, { number: 'KX230', price: '89.00', departs: '2026-03-15' })
  return [show(added), show(await flightByNumber(db, { number: 'KX101' })), show(await flightByNumber(db, { number: 'KX999' })), show(await countFlights(db, {}))]
}
