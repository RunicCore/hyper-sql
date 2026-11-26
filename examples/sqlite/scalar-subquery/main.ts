// A scalar subquery in the select list: an aggregate with no GROUP BY always gives one row, and max over no rows is null, so `biggest` can be null.
// SQLite gives the expression no type, so `-- @col biggest: number | null` states it; the book with no order prints biggest as null.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { biggestOrders } from './src/biggest-orders.sql'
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
  return biggestOrders(db, {}).map(show)
}
