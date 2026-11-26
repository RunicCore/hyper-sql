// SQLite stores an INTEGER in up to 64 bits, and a number holds a whole value only up to 2^53. `-- @type bigint` on the column in schema.sql gives it the type bigint in every
// query: a read gives the exact value and a bind takes a bigint. `editions` has no annotation, so it is a number, and a value that a number cannot hold would throw the decode error
// that says to use `@type bigint`. The copies of The Salt Road is 2^53 + 1, which a number would round.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { addTitle } from './src/add-title.sql'
import { titlesOver } from './src/titles-over.sql'

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  const out: string[] = []
  for (const t of addTitle(db, { isbn: '978-0-00-000001-7', title: 'The Salt Road', copies: 9007199254740993n, editions: 3 })) {
    out.push(typeof t.copies + ' ' + String(t.copies) + ', ' + typeof t.editions + ' ' + String(t.editions))
  }
  addTitle(db, { isbn: '978-0-00-000002-4', title: 'Night Ferries', copies: 1200n, editions: 1 })
  for (const t of titlesOver(db, { copies: 9007199254740992n })) out.push(t.isbn + ' ' + String(t.copies) + ' ' + String(t.editions))
  out.push(titlesOver(db, { copies: 0n }).map((t) => String(t.copies)).join(' '))
  return out
}
