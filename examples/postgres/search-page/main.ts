// A search page with the three dynamic marks in one statement: /*if :p*/ filters, an /*on :with_captain*/ flag (it adds a column and a LEFT JOIN, so the row type
// follows the flag) and a /*sort :order ...*/ choice. :limit and :offset meet no column, so `-- @param limit: number` types them (without it: "it is not compared
// with a column of the query, so its type is not known").
import type { PgDb } from '@exprtlabs/hyper-sql'
import { searchFlights } from './src/search-flights.sql'
import { addCaptain, addFlight } from './src/seed.sql'

export async function program(db: PgDb): Promise<string[]> {
  await addCaptain(db, { id: 1, name: 'Ines Costa' })
  await addCaptain(db, { id: 2, name: 'Jon Arnar' })
  await addFlight(db, { number: 'KX101', seats: 180, captainId: 1 })
  await addFlight(db, { number: 'KX230', seats: 96, captainId: null })
  await addFlight(db, { number: 'KX305', seats: 120, captainId: 2 })
  await addFlight(db, { number: 'KX412', seats: 150, captainId: 1 })
  return [
    JSON.stringify(await searchFlights(db, { limit: 2, offset: 0 })),
    JSON.stringify(await searchFlights(db, { limit: 2, offset: 2 })),
    JSON.stringify(await searchFlights(db, { number: 'KX_0%', min_seats: 100, order: 'emptiest', with_captain: true, limit: 5, offset: 0 })),
    JSON.stringify(await searchFlights(db, { order: 'fullest', with_captain: true, limit: 2, offset: 0 })),
  ]
}
