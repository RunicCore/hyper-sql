// /*sort :p a = x | b = y*/ x /*end*/ lets the caller pick the ORDER BY list by name: `order` is typed as the union of the choice names, so the caller
// never writes SQL. The text between the marks is the first choice, so that the file still runs as plain SQL; it is also the order when `order` is left out.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { sortedFlights } from './src/sorted-flights.sql'
import { addFlight } from './src/seed.sql'

export async function program(db: PgDb): Promise<string[]> {
  await addFlight(db, { number: 'KX305', origin: 'KEF', seats: 120 })
  await addFlight(db, { number: 'KX101', origin: 'AMS', seats: 180 })
  await addFlight(db, { number: 'KX230', origin: 'AMS', seats: 96 })
  const numbers = (rows: readonly { readonly number: string }[]): string => JSON.stringify(rows.map((f) => f.number))
  return [numbers(await sortedFlights(db, {})), numbers(await sortedFlights(db, { order: 'emptiest' })), numbers(await sortedFlights(db, { order: 'fullest' }))]
}
