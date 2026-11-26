// INSERT ... RETURNING gives rows: with no result annotation the function returns an array of rows typed from the RETURNING list. The id is made by the
// database and `stock` by its DEFAULT, so the row holds what was stored, where a plain INSERT would give only { changes, lastInsertRowid }.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { addBook } from './src/add-book.sql'

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  return [
    JSON.stringify(addBook(db, { title: 'The Salt Road', price_cents: 1450 })),
    JSON.stringify(addBook(db, { title: 'Night Ferries', price_cents: 990 })),
  ]
}
