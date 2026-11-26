// /*on :f*/ ... /*end*/ is in the SQL when the flag f is true, /*off :f*/ ... /*end*/ when it is false (here the size filter stays unless with_small is true);
// a flag has no value in the SQL and is `f?: boolean`. A flag that adds a column changes the row, so the function gets one overload for each combination of
// the flags (two flags, four overloads) and the row type follows the call: `with_captain: true` gives `captain`, null for a flight that has none (LEFT JOIN).
import type { PgDb } from '@exprtlabs/hyper-sql'
import { listFlights } from './src/list-flights.sql'
import { addCaptain, addFlight } from './src/seed.sql'

export async function program(db: PgDb): Promise<string[]> {
  await addCaptain(db, { id: 1, name: 'Ines Costa' })
  await addFlight(db, { number: 'KX101', seats: 180, captainId: 1 })
  await addFlight(db, { number: 'KX230', seats: 96, captainId: null })
  await addFlight(db, { number: 'KX305', seats: 120, captainId: null })
  return [
    JSON.stringify(await listFlights(db, {})),
    JSON.stringify(await listFlights(db, { with_captain: true })),
    JSON.stringify((await listFlights(db, { with_captain: true })).map((f) => f.captain)),
    JSON.stringify(await listFlights(db, { with_small: true })),
  ]
}
