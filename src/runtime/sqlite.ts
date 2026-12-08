// The SQLite adapter (spec #runtime, #portable): `sqlite(db)` takes any object of the DatabaseSync shape (node:sqlite and
// the HyperTS sys SQLite module both have it) and gives the handle that generated query functions take. It keeps one
// prepared statement for each (SQL text, readBigInts) pair, reads rows as arrays, and never imports a driver.
import { numberIfSafe, rowsError } from './decode.ts'
import type { Query, QueryOptions, SqlDb, SqlOutput, SqlValue, SqliteHandle, SqliteStatement } from './types.ts'

const MAX_CACHED_STATEMENTS = 512

function isOverflowRetry(wantBigInts: boolean, e: unknown): boolean {
  return !wantBigInts && e instanceof RangeError
}

function finalizeStatement(stmt: SqliteStatement): void {
  if (typeof stmt[Symbol.dispose] === 'function') stmt[Symbol.dispose]?.()
  else if (typeof stmt.dispose === 'function') stmt.dispose()
}

class SqliteDb implements SqlDb {
  readonly dialect = 'sqlite'
  private readonly db: SqliteHandle
  private readonly bigintStatements = new Map<string, SqliteStatement>()
  private readonly fastStatements = new Map<string, SqliteStatement>()

  constructor(db: SqliteHandle) {
    this.db = db
  }

  private statement(text: string, readBigInts: boolean): SqliteStatement {
    const cache = readBigInts ? this.bigintStatements : this.fastStatements
    const kept = cache.get(text)
    if (kept !== undefined) {
      cache.delete(text)
      cache.set(text, kept)
      return kept
    }
    if (cache.size >= MAX_CACHED_STATEMENTS) {
      for (const [oldKey, oldStmt] of cache) {
        cache.delete(oldKey)
        finalizeStatement(oldStmt)
        break
      }
    }
    const made = this.db.prepare(text)
    // When readBigInts is false, SQLite returns unboxed IEEE-754 numbers for INTEGERs in the safe range (avoiding bigint heap allocs).
    // When true (default), an INTEGER above 2^53 reaches the reads exact so decode.ts throws SqlDecodeError or int64 reads it.
    made.setReadBigInts(readBigInts)
    made.setReturnArrays(true)
    cache.set(text, made)
    return made
  }

  private rawAll(q: Query, params: readonly SqlValue[], options?: QueryOptions): ({ [name: string]: SqlOutput } | SqlOutput[])[] {
    options?.signal?.throwIfAborted()
    const wantBigInts = q.readBigInts !== false
    try {
      return this.statement(q.text, wantBigInts).all(...params)
    } catch (e) {
      if (!isOverflowRetry(wantBigInts, e)) throw e
      return this.statement(q.text, true).all(...params)
    }
  }

  all(q: Query, params: readonly SqlValue[], options?: QueryOptions): SqlOutput[][] {
    const raw = this.rawAll(q, params, options)
    const out: SqlOutput[][] = []
    for (const row of raw) {
      if (!Array.isArray(row)) throw rowsError(q, 'the database gave a row that is not an array')
      out.push(row)
    }
    return out
  }

  one(q: Query, params: readonly SqlValue[], options?: QueryOptions): SqlOutput[] | undefined {
    const raw = this.rawAll(q, params, options)
    if (raw.length === 0) return undefined
    if (raw.length > 1) throw rowsError(q, 'a statement annotated @one gave a second row')
    const row = raw[0]
    if (!Array.isArray(row)) throw rowsError(q, 'the database gave a row that is not an array')
    return row
  }

  run(q: Query, params: readonly SqlValue[], options?: QueryOptions): { changes: number; lastInsertRowid: number | bigint } {
    options?.signal?.throwIfAborted()
    const wantBigInts = q.readBigInts !== false
    let r: { changes: number | bigint; lastInsertRowid: number | bigint }
    try {
      r = this.statement(q.text, wantBigInts).run(...params)
    } catch (e) {
      if (!isOverflowRetry(wantBigInts, e)) throw e
      r = this.statement(q.text, true).run(...params)
    }
    const changes = numberIfSafe(r.changes) // bigints when setReadBigInts(true): a safe one is the number it was before
    if (typeof changes !== 'number') throw rowsError(q, 'the database gave a count of changes that is not a safe number')
    return { changes, lastInsertRowid: numberIfSafe(r.lastInsertRowid) }
  }

  [Symbol.dispose](): void {
    for (const stmt of this.bigintStatements.values()) finalizeStatement(stmt)
    for (const stmt of this.fastStatements.values()) finalizeStatement(stmt)
    this.bigintStatements.clear()
    this.fastStatements.clear()
  }
}

export function sqlite(db: SqliteHandle): SqlDb {
  return new SqliteDb(db)
}
