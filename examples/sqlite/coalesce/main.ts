// coalesce with a NOT NULL last argument is NOT NULL: discount_cents is number | null, `discount` (coalesce(discount_cents, 0)) is number.
// The row for the book with no discount shows the null column next to the filled one.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { netPrices } from './src/net-prices.sql'
import { addBook } from './src/seed.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', priceCents: 1450, discountCents: 200 })
  addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', priceCents: 990, discountCents: null })
  return netPrices(db, {}).map(show)
}
