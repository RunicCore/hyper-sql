// SQLite has no array parameter: `col IN (SELECT value FROM json_each(:isbns))` is the form that the build accepts for a list. `isbns` is typed
// string[] and the adapter binds it as JSON text; an empty list gives no rows.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { booksByIsbns } from './src/books-by-isbns.sql'
import { addBook } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', priceCents: 1450 })
  addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', priceCents: 990 })
  addBook(db, { isbn: '978-0-00-000003-1', title: 'Harbour Lights', priceCents: 2200 })
  return [
    show(booksByIsbns(db, { isbns: ['978-0-00-000003-1', '978-0-00-000001-7', '978-0-00-000009-3'] })),
    show(booksByIsbns(db, { isbns: [] })),
  ]
}
