// An UPDATE whose SET items are optional: /*if :p*/ c = :p, /*end*/ is one whole item with its comma, and the call sets it only when p is given.
// The item `revision = revision + 1` stays outside every part, so the form with every part off is still a valid UPDATE. blurb allows NULL, so
// `blurb: null` sets NULL and leaving blurb out keeps the stored value.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { bookByIsbn } from './src/book-by-isbn.sql'
import { updateBook } from './src/update-book.sql'
import { addBook } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', blurb: 'A river novel', priceCents: 1450 })
  const isbn = '978-0-00-000001-7'
  const out: string[] = []
  out.push(show(updateBook(db, { isbn }).changes))
  out.push(show(bookByIsbn(db, { isbn })))
  out.push(show(updateBook(db, { isbn, price_cents: 1650 }).changes))
  out.push(show(bookByIsbn(db, { isbn })))
  out.push(show(updateBook(db, { isbn, title: 'The Salt Road (2nd ed.)', blurb: null }).changes))
  out.push(show(bookByIsbn(db, { isbn })))
  return out
}
