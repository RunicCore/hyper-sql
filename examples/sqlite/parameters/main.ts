// Parameters are written :name in the SQL and passed by name in an object. The mapper takes the type of each one from the column that it meets
// (min and max are numbers). It also reads a few fixed shapes, so that these need no annotation: LIMIT and OFFSET (numbers), BETWEEN (the column's type),
// a LIKE pattern of literals joined by || (a string), CAST (the type that it names), count(*) compared with a parameter (a number) and a row value
// (each parameter takes the type of the column at its position). See search-books.sql and price-counts.sql. A name that the SQL uses twice is one property (:key in find-book.sql). Here it meets two columns, and each column is its
// own type, so the build says "parameter key: its uses give different types; add -- @param key: <type>" and the `-- @param key: string` annotation settles it.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { booksBetween } from './src/books-between.sql'
import { findBook } from './src/find-book.sql'
import { priceCounts } from './src/price-counts.sql'
import { searchBooks } from './src/search-books.sql'
import { addBook } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', priceCents: 1450 })
  addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', priceCents: 990 })
  addBook(db, { isbn: '978-0-00-000003-1', title: 'Harbour Lights', priceCents: 2200 })
  addBook(db, { isbn: '978-0-00-000004-8', title: 'Quiet Harbour', priceCents: 990 })
  return [
    show(booksBetween(db, { min: 1000, max: 2000 })),
    show(findBook(db, { key: '978-0-00-000002-4' })),
    show(findBook(db, { key: 'Harbour Lights' })),
    show(findBook(db, { key: 'Missing' })),
    show(searchBooks(db, { text: 'a', low: 900, high: 2000, afterPrice: 990, afterTitle: 'Night Ferries', limit: 2, skip: 0 })),
    show(priceCounts(db, { below: 2000, atLeast: 2 })),
  ]
}
