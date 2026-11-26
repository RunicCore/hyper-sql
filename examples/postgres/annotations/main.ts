// Three annotations over the Postgres types, with the project's default type map (int8 is bigint, a timestamp is text). `-- @type` in schema.sql gives a column the TS type that the
// annotation names, one that the database type allows: a union of labels (status; the read checks it, so a label outside the union throws), number over an int8 (distance_km;
// the read checks that it is a safe integer) and Date over a timestamptz (departs). Each is one column's choice, where the options in tsconfig.json change every column.
// `-- @col arrives: Date` gives a type to an expression: the database gives timestamptz or NULL, and the annotation claims a Date, which the read proves on every row.
// `-- @param limit: number` gives a type to a parameter: LIMIT takes an int8, which is a bigint until an annotation says number (a bind of a number that is not a safe integer throws).
import type { PgDb } from '@exprtlabs/hyper-sql'
import { flightsSince } from './src/flights-since.sql'
import { addFlight, divertFlight } from './src/seed.sql'

async function attempt(f: () => Promise<unknown>): Promise<string> {
  try {
    return JSON.stringify(await f())
  } catch (e) {
    return e instanceof Error ? e.message : 'thrown'
  }
}

export async function program(db: PgDb): Promise<string[]> {
  await addFlight(db, { number: 'KX101', status: 'scheduled', distanceKm: 2300, departs: new Date('2026-03-14T18:30:00Z') })
  await addFlight(db, { number: 'KX230', status: 'scheduled', distanceKm: 1700, departs: new Date('2026-03-14T07:05:00Z') })
  await addFlight(db, { number: 'KX305', status: 'delayed', distanceKm: 1900, departs: new Date('2026-03-15T09:00:00Z') })
  const since = new Date('2026-03-14T00:00:00Z')
  const out = [await attempt(() => flightsSince(db, { since, limit: 5 })), await attempt(() => flightsSince(db, { since, limit: 1 }))]
  await divertFlight(db, { number: 'KX305' })
  out.push(await attempt(() => flightsSince(db, { since, limit: 1 })))
  out.push(await attempt(() => flightsSince(db, { since, limit: 5 })))
  return out
}
