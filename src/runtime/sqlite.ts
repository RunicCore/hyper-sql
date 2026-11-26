// The SQLite adapter (spec #runtime, #portable): `sqlite(db)` takes any object of the DatabaseSync shape (node:sqlite and
// the HyperTS sys SQLite module both have it) and gives the handle that generated query functions take. It keeps one
// prepared statement for each SQL text, reads rows as arrays, and never imports a driver.
import { numberIfSafe, rowsError } from './decode.ts'
import type { Query, SqlDb, SqlOutput, SqlValue, SqliteHandle, SqliteStatement } from './types.ts'

class SqliteDb implements SqlDb {
  readonly dialect = 'sqlite'
  private readonly db: SqliteHandle
  private readonly statements = new Map<string, SqliteStatement>()

  constructor(db: SqliteHandle) {
    this.db = db
  }

  private statement(text: string): SqliteStatement {
    const kept = this.statements.get(text)
    if (kept !== undefined) return kept
    const made = this.db.prepare(text)
    made.setReadBigInts(true) // an INTEGER above 2^53 reaches the reads exact (a read of a number narrows it, decode.ts); without it the driver throws its own error
    made.setReturnArrays(true)
    this.statements.set(text, made)
    return made
  }

  all(q: Query, params: readonly SqlValue[]): SqlOutput[][] {
    const out: SqlOutput[][] = []
    for (const row of this.statement(q.text).all(...params)) {
      if (!Array.isArray(row)) throw rowsError(q, 'the database gave a row that is not an array')
      out.push(row)
    }
    return out
  }

  one(q: Query, params: readonly SqlValue[]): SqlOutput[] | undefined {
    const rows = this.all(q, params)
    if (rows.length > 1) throw rowsError(q, 'a statement annotated @one gave a second row')
    return rows[0]
  }

  run(q: Query, params: readonly SqlValue[]): { changes: number; lastInsertRowid: number | bigint } {
    const r = this.statement(q.text).run(...params)
    const changes = numberIfSafe(r.changes) // bigints, as the rows are (setReadBigInts): a safe one is the number it was before
    if (typeof changes !== 'number') throw rowsError(q, 'the database gave a count of changes that is not a safe number')
    return { changes, lastInsertRowid: numberIfSafe(r.lastInsertRowid) }
  }
}

export function sqlite(db: SqliteHandle): SqlDb {
  return new SqliteDb(db)
}
