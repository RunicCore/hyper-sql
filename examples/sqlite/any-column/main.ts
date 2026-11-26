// A STRICT table may have an ANY column: SQLite keeps the type of each value that it is given, so the TS type is the union of what SQLite stores, number | bigint
// | string | Uint8Array (and null here, as the column allows it), and the caller narrows it. `-- @col value: number` reads the column as a number (a value that is not
// one throws), so the query keeps only the rows whose typeof(value) is integer or real; the text '208' of the second book stays out (the number 320 was bound as a real).
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { addFact } from './src/add-fact.sql'
import { factsOf } from './src/facts-of.sql'
import { pageCounts } from './src/page-counts.sql'

// What a value of an ANY column is, as a word and its text.
function describe(v: number | bigint | string | Uint8Array | null): string {
  if (v === null) return 'null'
  if (v instanceof Uint8Array) return 'blob of ' + String(v.length) + ' bytes'
  return typeof v + ' ' + String(v)
}

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  const isbn = '978-0-00-000001-7'
  addFact(db, { isbn, fact: 'pages', value: 320 })
  addFact(db, { isbn, fact: 'edition', value: 'second' })
  addFact(db, { isbn, fact: 'cover', value: new Uint8Array([1, 2, 3]) })
  addFact(db, { isbn, fact: 'translator', value: null })
  addFact(db, { isbn: '978-0-00-000002-4', fact: 'pages', value: '208' })
  addFact(db, { isbn: '978-0-00-000003-1', fact: 'pages', value: 412 })
  return [...factsOf(db, { isbn }).map((f) => f.fact + ': ' + describe(f.value)), JSON.stringify(pageCounts(db, {}))]
}
