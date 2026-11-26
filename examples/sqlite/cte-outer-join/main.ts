// A CTE behind an outer join: `ordered` lists the books that have an order, and the LEFT JOIN gives a book with no order no `ordered` row. The column
// keeps its type through the CTE and the join alone makes it nullable (string | null), with no annotation; the book with no order prints ordered_isbn as null.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { orderedBooks } from './src/ordered-books.sql'
import { addAuthor, addBook, addOrder } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addAuthor(db, { id: 1, name: 'Mara Lind' })
  addAuthor(db, { id: 2, name: 'Tomas Reyes' })
  addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', priceCents: 1450, authorId: 1 })
  addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', priceCents: 990, authorId: null })
  addOrder(db, { isbn: '978-0-00-000001-7', qty: 2 })
  addOrder(db, { isbn: '978-0-00-000001-7', qty: 3 })
  return orderedBooks(db, {}).map(show)
}
