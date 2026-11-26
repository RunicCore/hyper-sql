// A view is a table of the lock, and so is a materialized view. Every view column is nullable: isbn and title are string | null in the row of cards,
// although books has them NOT NULL. `-- @col isbn: string` in card-by-isbn.sql drops that null, and the read then checks each row. author and doubled
// are expressions of the view: Postgres gives their types (text, int4), so they need no annotation. The materialized view `priced` was made in schema.sql
// from the book that schema.sql inserted, so it holds that one book and not the ones that program adds.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { cardByIsbn } from './src/card-by-isbn.sql'
import { cards } from './src/cards.sql'
import { priced } from './src/priced.sql'
import { addAuthor, addBook } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export async function program(db: PgDb): Promise<string[]> {
  await addAuthor(db, { id: 1, name: 'Mira Voss' })
  await addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', authorId: 1, priceCents: 1450 })
  await addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', authorId: 1, priceCents: 990 })
  return [...(await cards(db, { pattern: '%e%' })).map(show), show(await cardByIsbn(db, { isbn: '978-0-00-000002-4' })), show(await cardByIsbn(db, { isbn: 'none' })), ...(await priced(db, {})).map(show)]
}
