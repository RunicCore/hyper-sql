// A SqliteDatabase (src/host.ts) over the SQLite WASM build (@sqlite.org/sqlite-wasm, oo1 API, main thread). The loaded module is a
// parameter, as the random source of host.ts is: this file holds only a type import, so no program that builds natively reaches the
// package. The column metadata is the C API's (the build has SQLITE_ENABLE_COLUMN_METADATA, probed in playground/probe). The
// differences from node:sqlite that a reader can meet: an INTEGER above 2^53 reads as a bigint even without setReadBigInts (node
// throws), and a BLOB bound from any ArrayBufferView is bound as its bytes.
import type { Database, PreparedStatement, Sqlite3Static, SqlValue as WasmValue } from '@sqlite.org/sqlite-wasm'
import type { Host, SqliteDatabase } from '../../src/host.ts'
import type { SqlOutput, SqlValue, SqliteColumn, SqliteStatement } from '../../src/runtime/types.ts'

// oo1 puts the result code before SQLite's message ("SQLITE_ERROR: sqlite3 result code 1: no such table: t"); node:sqlite throws the message alone.
const RESULT_CODE = /^SQLITE_\w+: sqlite3 result code \d+: /

function attempt<T>(sqlite3: Sqlite3Static, f: () => T): T {
  try {
    return f()
  } catch (e) {
    if (e instanceof sqlite3.SQLite3Error) throw new Error(e.message.replace(RESULT_CODE, ''))
    throw e
  }
}

function bindable(v: SqlValue): string | number | bigint | null | Uint8Array {
  return ArrayBuffer.isView(v) ? new Uint8Array(v.buffer, v.byteOffset, v.byteLength) : v
}

function output(v: WasmValue): SqlOutput {
  if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint' || v instanceof Uint8Array) return v
  throw new Error('SQLite WASM gave a cell that is not a SQLite value')
}

class WasmStatement implements SqliteStatement {
  private readonly sqlite3: Sqlite3Static
  private readonly db: Database
  private readonly stmt: PreparedStatement
  private readBigInts = false
  private returnArrays = false

  constructor(sqlite3: Sqlite3Static, db: Database, sql: string) {
    this.sqlite3 = sqlite3
    this.db = db
    this.stmt = attempt(sqlite3, () => db.prepare(sql))
  }

  columns(): SqliteColumn[] {
    const { capi } = this.sqlite3
    const out: SqliteColumn[] = []
    for (let i = 0; i < this.stmt.columnCount; i++) {
      out.push({
        column: capi.sqlite3_column_origin_name(this.stmt, i),
        database: capi.sqlite3_column_database_name(this.stmt, i),
        name: this.stmt.getColumnName(i),
        table: capi.sqlite3_column_table_name(this.stmt, i),
        type: capi.sqlite3_column_decltype(this.stmt, i),
      })
    }
    return out
  }

  // Binds `params`, steps to the end and calls `each` at every row. The statement is reset after, so it holds no lock between calls.
  private execute(params: readonly SqlValue[], each: () => void): void {
    attempt(this.sqlite3, () => {
      try {
        this.stmt.reset(true)
        if (params.length > 0) this.stmt.bind(params.map(bindable))
        while (this.stmt.step()) each()
      } finally {
        this.stmt.reset()
      }
    })
  }

  private cell(i: number): SqlOutput {
    const { capi } = this.sqlite3
    const v = output(this.stmt.get(i))
    return this.readBigInts && typeof v === 'number' && capi.sqlite3_column_type(this.stmt, i) === capi.SQLITE_INTEGER ? BigInt(v) : v
  }

  all(...params: SqlValue[]): ({ [name: string]: SqlOutput } | SqlOutput[])[] {
    const rows: ({ [name: string]: SqlOutput } | SqlOutput[])[] = []
    this.execute(params, () => {
      const cells = Array.from({ length: this.stmt.columnCount }, (_, i) => this.cell(i))
      rows.push(this.returnArrays ? cells : Object.fromEntries(cells.map((c, i) => [this.stmt.getColumnName(i), c])))
    })
    return rows
  }

  run(...params: SqlValue[]): { changes: number | bigint; lastInsertRowid: number | bigint } {
    this.execute(params, () => {})
    const changes = this.db.changes(false, true)
    const rowid = this.sqlite3.capi.sqlite3_last_insert_rowid(this.db)
    return this.readBigInts ? { changes, lastInsertRowid: rowid } : { changes: Number(changes), lastInsertRowid: Number(rowid) }
  }

  setReadBigInts(enabled: boolean): void {
    this.readBigInts = enabled
  }

  setReturnArrays(enabled: boolean): void {
    this.returnArrays = enabled
  }
}

class WasmDatabase implements SqliteDatabase {
  private readonly sqlite3: Sqlite3Static
  private readonly db: Database

  constructor(sqlite3: Sqlite3Static, path: string) {
    this.sqlite3 = sqlite3
    this.db = attempt(sqlite3, () => new sqlite3.oo1.DB(path, 'c'))
  }

  prepare(sql: string): SqliteStatement {
    return new WasmStatement(this.sqlite3, this.db, sql)
  }

  exec(sql: string): void {
    attempt(this.sqlite3, () => this.db.exec(sql))
  }

  // oo1 finalizes the statements that are still open.
  close(): void {
    this.db.close()
  }
}

// The `openSqlite` of a Host (browserHost, host.ts) over a loaded SQLite WASM module.
export function wasmSqlite(sqlite3: Sqlite3Static): Host['openSqlite'] {
  return (path) => new WasmDatabase(sqlite3, path)
}
