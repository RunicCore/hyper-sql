// Several statements in one file: each `-- @name x` line starts a statement, and the build makes one function of it (src/catalog.sql gives titles,
// cheapest and addBook). A statement with no result annotation gives rows (@many); an INSERT with no RETURNING gives its change count (@exec).
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { addBook, cheapest, titles } from './src/catalog.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  const added = [
    addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', priceCents: 1450 }),
    addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', priceCents: 990 }),
  ]
  return [show(added.map((r) => r.changes)), show(titles(db, {})), show(cheapest(db, {}))]
}
