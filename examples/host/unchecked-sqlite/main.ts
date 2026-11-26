// SQL that is data: the text of a report is a row of the reports table, so the build cannot type it. `unchecked<Row>(db, text, params, decode)` runs it with
// ?1 parameters, and `decode` reads each row with the typed reads, so a value that is not what the Row says is refused at run time (the report
// `broken` gives the price as text, and `int` says so).
import { SqlDecodeError, int, sqlite, text, unchecked } from '@exprtlabs/hyper-sql'
import type { SqlDb, SqliteHandle } from '@exprtlabs/hyper-sql'
import { reportSql } from './src/report-sql.sql'
import { addBook, addReport } from './src/seed.sql'

interface Priced {
  readonly title: string
  readonly priceCents: number
}

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

function runReport(db: SqlDb, name: string, limit: number): string {
  const report = reportSql(db, { name })
  if (report === undefined) return 'no report ' + name
  try {
    return show(unchecked<Priced>(db, report.sql, [limit], (cells, q) => ({ title: text(cells[0], q, 'title'), priceCents: int(cells[1], q, 'price_cents') })))
  } catch (e) {
    return e instanceof SqlDecodeError ? e.message : 'unexpected error'
  }
}

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addBook(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', priceCents: 1450 })
  addBook(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', priceCents: 990 })
  addReport(db, { name: 'cheap', sql: 'SELECT title, price_cents FROM books WHERE price_cents <= ?1 ORDER BY price_cents' })
  addReport(db, { name: 'broken', sql: 'SELECT title, CAST(price_cents AS TEXT) FROM books WHERE price_cents <= ?1' })
  return [runReport(db, 'cheap', 1500), runReport(db, 'broken', 1500), runReport(db, 'missing', 1500)]
}
