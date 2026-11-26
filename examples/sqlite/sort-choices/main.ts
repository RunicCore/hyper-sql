// /*sort :p a = x | b = y*/ x /*end*/ lets the caller pick the ORDER BY list by name: `order` is typed as the union of the choice names, so the caller
// never writes SQL. The text between the marks is the first choice, so that the file still runs as plain SQL; it is also the order when `order` is left out.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { sortedBooks } from './src/sorted-books.sql'
import { addBook } from './src/seed.sql'

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', priceCents: 1450 })
  addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', priceCents: 990 })
  addBook(db, { isbn: '978-0-00-000003-1', title: 'Harbour Lights', priceCents: 2200 })
  const titles = (rows: readonly { readonly title: string }[]): string => JSON.stringify(rows.map((b) => b.title))
  return [titles(sortedBooks(db, {})), titles(sortedBooks(db, { order: 'cheapest' })), titles(sortedBooks(db, { order: 'priciest' }))]
}
