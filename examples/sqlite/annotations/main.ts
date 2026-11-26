// Three annotations. `-- @type` in schema.sql gives a column a TS type: a brand (Isbn from './src/ids.ts', so an isbn that a query returned is the only value that
// fits the :isbn parameter) and a union of labels (the read checks it, so a binding outside the union throws). No typed parameter writes an Isbn from text, or a
// label outside the union, so addBooks and boxBook in src/seed.sql carry those values as SQL text. `-- @col shelf_value: number` gives a type to an expression,
// whose type the database cannot solve; `-- @param minValue: number` gives a type to a parameter that is compared with an expression, not with a column (LIMIT :limit needs no annotation).
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { bookByIsbn } from './src/book-by-isbn.sql'
import { addBooks, boxBook } from './src/seed.sql'
import { shelfValues } from './src/shelf-values.sql'

function attempt(f: () => unknown): string {
  try {
    return JSON.stringify(f())
  } catch (e) {
    return e instanceof Error ? e.message : 'thrown'
  }
}

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addBooks(db, {})
  const rows = shelfValues(db, { minValue: 4000, limit: 5 })
  const out = rows.map((r) => JSON.stringify(r))
  for (const r of rows) out.push('before: ' + attempt(() => bookByIsbn(db, { isbn: r.isbn })))
  boxBook(db, { title: 'Harbour Lights' })
  for (const r of rows) out.push('after: ' + attempt(() => bookByIsbn(db, { isbn: r.isbn })))
  return out
}
