// The Postgres adapter (spec #runtime, #portable): `postgres(client)` takes any object with the pg-style call
// `query({ text, values, rowMode: 'array', types })` (pg's Client has it; no driver is imported) and gives the asynchronous
// handle that generated query functions take. Rows are arrays, and the type parser returns each value as the cell that the table of
// src/pg-types.ts gives its type: a number, 0 or 1, or the server's text. So int8, numeric, the date types and JSON reach the reads as the
// server wrote them and the reads (not the driver) decide the TS value; count(*) then reads as bigint and never meets the driver's default.
// `transaction` sends BEGIN on the one client and gives its body a handle of the same type.
import { cellOfOid, cellParser } from '../pg-types.ts'
import { rowsError } from './decode.ts'
import type { PgClient, PgDb, PgResult, PgTypeParsers, Query, SqlOutput, SqlValue } from './types.ts'

class Parsers implements PgTypeParsers {
  getTypeParser(oid: number, _format: string): (text: string) => number | string {
    return cellParser(cellOfOid(oid))
  }
}

// The one parser object of the adapter: pg asks it for each column of each result.
export const pgTypes: PgTypeParsers = new Parsers()

// A transaction that the adapter refuses or that the server did not commit.
export class SqlTransactionError extends Error {}

// The one place that makes the error. HyperTS builds a `new` of this class only outside a generic method: in `transaction<T>` it stops the link at the call with
// `shape:unknown:<module>__X__t_SqlTransactionError`, so the method throws the result of this function.
function transactionError(message: string): SqlTransactionError {
  return new SqlTransactionError(message)
}

const OPEN = 'transaction: a transaction is open on this client; run the work on the tx that it gave you (pass tx to the function), and do not start another'
const ENDED = 'transaction: this tx belongs to a transaction that has ended; run the work inside the callback, or on the handle that postgres(client) gave'
const ABORTED = 'transaction: the server rolled the transaction back at COMMIT because a statement in it failed and the callback caught the error; let that error leave the callback'

// What the handles of one client share: the tx of the open transaction, if any. While it is set, the one connection runs only that tx's
// statements: a statement of the root handle would join the transaction, and a second BEGIN would run inside it.
interface Connection {
  tx: PgHandle | undefined
}

class PgHandle implements PgDb {
  readonly dialect = 'postgres'
  private readonly client: PgClient
  private readonly connection: Connection
  private readonly inTx: boolean // the handle that `transaction` gave its body

  constructor(client: PgClient, connection: Connection, inTx: boolean) {
    this.client = client
    this.connection = connection
    this.inTx = inTx
  }

  // The root handle may run statements while no transaction is open, a tx only while its own transaction is.
  private check(): void {
    if (this.connection.tx === (this.inTx ? this : undefined)) return
    throw transactionError(this.inTx ? ENDED : OPEN)
  }

  private send(text: string, params: readonly SqlValue[]): Promise<PgResult> {
    return this.client.query({ text, values: params, rowMode: 'array', types: pgTypes })
  }

  async all(q: Query, params: readonly SqlValue[]): Promise<SqlOutput[][]> {
    this.check()
    const result = await this.send(q.text, params)
    const out: SqlOutput[][] = []
    for (const row of result.rows) {
      if (!Array.isArray(row)) throw rowsError(q, 'the database gave a row that is not an array')
      out.push(row)
    }
    return out
  }

  async one(q: Query, params: readonly SqlValue[]): Promise<SqlOutput[] | undefined> {
    const rows = await this.all(q, params)
    if (rows.length > 1) throw rowsError(q, 'a statement annotated @one gave a second row')
    return rows[0]
  }

  async run(q: Query, params: readonly SqlValue[]): Promise<{ changes: number }> {
    this.check()
    const result = await this.send(q.text, params)
    if (typeof result.rowCount !== 'number') throw rowsError(q, 'the database gave no count of changes')
    return { changes: result.rowCount }
  }

  async transaction<T>(body: (tx: PgDb) => Promise<T>): Promise<T> {
    this.check()
    if (this.inTx) throw transactionError(OPEN)
    const tx = new PgHandle(this.client, this.connection, true)
    this.connection.tx = tx
    try {
      await this.send('BEGIN', [])
      let result: T
      try {
        result = await body(tx)
      } catch (e) {
        await this.send('ROLLBACK', []).catch(() => undefined) // the error of the body is the one to report, also when the connection is gone
        throw e
      }
      const done = await this.send('COMMIT', [])
      if (done.command !== 'COMMIT') throw transactionError(ABORTED)
      return result
    } finally {
      this.connection.tx = undefined
    }
  }
}

// One handle for each client: the guard of `transaction` is the state that a handle and its tx share, so two handles on one client do not share it.
export function postgres(client: PgClient): PgDb {
  return new PgHandle(client, { tx: undefined }, false)
}
