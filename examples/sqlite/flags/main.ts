// /*on :f*/ ... /*end*/ is in the SQL when the flag f is true, /*off :f*/ ... /*end*/ when it is false (here the stock filter stays unless sold_out is true);
// a flag has no value in the SQL and is `f?: boolean`. A flag that adds a column changes the row, so the function gets one overload for each combination of
// the flags (two flags, four overloads) and the row type follows the call: `with_author: true` gives `author`, null for a book that has none (LEFT JOIN).
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { listBooks } from './src/list-books.sql'
import { addAuthor, addBook } from './src/seed.sql'

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addAuthor(db, { id: 1, name: 'Mara Lind' })
  addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', priceCents: 1450, stock: 3, authorId: 1 })
  addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', priceCents: 990, stock: 0, authorId: null })
  addBook(db, { isbn: '978-0-00-000003-1', title: 'Harbour Lights', priceCents: 2200, stock: 5, authorId: null })
  return [
    JSON.stringify(listBooks(db, {})),
    JSON.stringify(listBooks(db, { with_author: true })),
    JSON.stringify(listBooks(db, { with_author: true }).map((b) => b.author)),
    JSON.stringify(listBooks(db, { sold_out: true })),
  ]
}
