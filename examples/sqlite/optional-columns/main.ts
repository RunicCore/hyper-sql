// An INSERT with optional columns: a column and its value are two parts with one name, each one item with its comma in front. A NOT NULL column with no
// DEFAULT cannot be optional (a part for title gets "column title is NOT NULL and has no default, so it cannot be left out"); price_cents and stock have one in
// schema.sql, so leaving them out stores the default, and the RETURNING list shows what was stored.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { addBook } from './src/add-book.sql'

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  return [
    JSON.stringify(addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road' })),
    JSON.stringify(addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', price_cents: 990 })),
    JSON.stringify(addBook(db, { isbn: '978-0-00-000003-1', title: 'Harbour Lights', price_cents: 2200, stock: 5 })),
  ]
}
