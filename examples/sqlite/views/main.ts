// A view is a table of the lock: `book_cards` is read like a table. The database gives every view column as nullable, so isbn and title are
// string | null in the row of cards. `-- @col isbn: string` in card-by-isbn.sql drops that null, and the read then checks each row. author and
// doubled are expressions of the view, whose type the database cannot give: each has a `-- @type` annotation in schema.sql.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { cardByIsbn } from './src/card-by-isbn.sql'
import { cards } from './src/cards.sql'
import { addAuthor, addBook } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addAuthor(db, { id: 1, name: 'Mira Voss' })
  addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', authorId: 1, priceCents: 1450 })
  addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', authorId: 1, priceCents: 990 })
  return [...cards(db, { pattern: '%e%' }).map(show), show(cardByIsbn(db, { isbn: '978-0-00-000002-4' })), show(cardByIsbn(db, { isbn: 'none' }))]
}
