// One statement in a file: src/book-by-isbn.sql is one SELECT, and `bookByIsbn` is the function that the build makes of it. An annotation on its first line
// (`-- @one`) says it gives one row or undefined. The runner (scripts/examples.js) gives `program` a SQLite database that already holds schema.sql;
// what `program` returns, one text for each line, is compared with expected.txt.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { bookByIsbn } from './src/book-by-isbn.sql'
import { addBook } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', priceCents: 1450 })
  addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', priceCents: 990 })
  return [show(bookByIsbn(db, { isbn: '978-0-00-000001-7' })), show(bookByIsbn(db, { isbn: '978-0-00-000009-3' }))]
}
