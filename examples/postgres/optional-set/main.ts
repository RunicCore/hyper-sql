// An UPDATE whose SET items are optional: /*if :p*/ c = :p, /*end*/ is one whole item with its comma, and the call sets it only when p is given.
// The item `revision = revision + 1` stays outside every part, so the form with every part off is still a valid UPDATE. gate allows NULL, so
// `gate: null` sets NULL and leaving gate out keeps the stored value. Postgres gives the change count as a promise.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { flightByNumber } from './src/flight-by-number.sql'
import { updateFlight } from './src/update-flight.sql'
import { addFlight } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export async function program(db: PgDb): Promise<string[]> {
  await addFlight(db, { number: 'KX101', destination: 'LIS', gate: 'B4', seats: 180 })
  const number = 'KX101'
  const out: string[] = []
  out.push(show((await updateFlight(db, { number })).changes))
  out.push(show(await flightByNumber(db, { number })))
  out.push(show((await updateFlight(db, { number, seats: 150 })).changes))
  out.push(show(await flightByNumber(db, { number })))
  out.push(show((await updateFlight(db, { number, destination: 'OPO', gate: null })).changes))
  out.push(show(await flightByNumber(db, { number })))
  return out
}
