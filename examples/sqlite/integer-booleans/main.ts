// SQLite has no boolean: a flag is the INTEGER 0 or 1. `-- @type boolean` on the column in schema.sql gives it the type boolean in every query: a read turns 0 or 1 into false
// or true and a bind writes 1 or 0. `signed` allows NULL, so it is boolean | null. An expression gets the same from an annotation on the select item, `-- @col cheap: boolean`.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { booksInPrint } from './src/books-in-print.sql'
import { setInPrint } from './src/set-in-print.sql'
import { addBook } from './src/seed.sql'

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', priceCents: 1450, inPrint: true, signed: true })
  addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', priceCents: 990, inPrint: true, signed: null })
  addBook(db, { isbn: '978-0-00-000003-1', title: 'Harbour Lights', priceCents: 2200, inPrint: false, signed: false })
  const out: string[] = []
  out.push(JSON.stringify(booksInPrint(db, { in_print: true })))
  out.push(JSON.stringify(booksInPrint(db, { in_print: false })))
  out.push(String(setInPrint(db, { isbn: '978-0-00-000002-4', in_print: false }).changes))
  out.push(JSON.stringify(booksInPrint(db, { in_print: false }).map((b) => b.isbn)))
  return out
}
