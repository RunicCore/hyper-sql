// A search page with the three dynamic marks in one statement: /*if :p*/ filters, an /*on :with_author*/ flag (it adds a column and a LEFT JOIN, so the row type
// follows the flag) and a /*sort :order ...*/ choice. :limit and :offset meet no column, and the mapper types them as numbers from LIMIT and OFFSET.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { searchBooks } from './src/search-books.sql'
import { addAuthor, addBook } from './src/seed.sql'

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addAuthor(db, { id: 1, name: 'Mara Lind' })
  addAuthor(db, { id: 2, name: 'Tomas Reyes' })
  addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', priceCents: 1450, authorId: 1 })
  addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', priceCents: 990, authorId: null })
  addBook(db, { isbn: '978-0-00-000003-1', title: 'Harbour Lights', priceCents: 2200, authorId: 2 })
  addBook(db, { isbn: '978-0-00-000004-8', title: 'The Glass Orchard', priceCents: 1800, authorId: 1 })
  return [
    JSON.stringify(searchBooks(db, { limit: 2, offset: 0 })),
    JSON.stringify(searchBooks(db, { limit: 2, offset: 2 })),
    JSON.stringify(searchBooks(db, { title: 'The %', max_cents: 1500, order: 'cheapest', with_author: true, limit: 5, offset: 0 })),
    JSON.stringify(searchBooks(db, { order: 'priciest', with_author: true, limit: 2, offset: 0 })),
  ]
}
