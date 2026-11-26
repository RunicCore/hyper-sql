// The plain Node host: the runner opens `new DatabaseSync(':memory:')` of node:sqlite, the call a Node program makes, and `sqlite(raw)` takes that
// object as it is (it has the `prepare` that the adapter calls). An INSERT annotated @exec gives { changes, lastInsertRowid }, and the rowid that
// node:sqlite reports finds the row again with a typed @one.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { addBook, bookById } from './src/books.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  const first = addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', priceCents: 1450 })
  const second = addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', priceCents: 990 })
  return [show(first), show(second), show(bookById(db, { id: Number(second.lastInsertRowid) })), show(bookById(db, { id: 9 }))]
}
