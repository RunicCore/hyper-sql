// The Postgres adapter (spec #runtime, #portable): `postgres(client)` takes any object with the pg-style call
// `query({ text, values, rowMode: 'array', types })` (pg's Client has it; no driver is imported) and gives the asynchronous
// handle that generated query functions take. In text mode, the type parser returns each value as the cell that src/pg-types.ts
// gives its type: a number, 0 or 1, or the server's text. In binary mode (`options.binary` or `client.binaryMode === true`, e.g.
// hyper-pg), queries are sent with `binary: true` and no text `types` override so native cells flow straight into decode.ts / convert.ts.
// `transaction` and `beginTransaction` manage BEGIN / COMMIT / ROLLBACK on the one client.
import { cellOfOid, cellParser } from '../pg-types.ts'
import { rowsError } from './decode.ts'
import type { PgClient, PgDb, PgResult, PgTx, PgTypeParsers, PostgresOptions, Query, QueryOptions, SqlOutput, SqlValue } from './types.ts'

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

function signalOf(options?: QueryOptions | AbortSignal): AbortSignal | undefined {
  if (options === undefined) return undefined
  return 'aborted' in options ? options : options.signal
}

const OPEN = 'transaction: a transaction is open on this client; run the work on the tx that it gave you (pass tx to the function), and do not start another'
const ENDED = 'transaction: this tx belongs to a transaction that has ended; run the work inside the callback, or on the handle that postgres(client) gave'
const ABORTED = 'transaction: the server rolled the transaction back at COMMIT because a statement in it failed and the callback caught the error; let that error leave the callback'

// What the handles of one client share: the tx of the open transaction, if any. While it is set, the one connection runs only that tx's
// statements: a statement of the root handle would join the transaction, and a second BEGIN would run inside it.
interface Connection {
  tx: PgHandle | undefined
}

class PgHandle implements PgDb, PgTx {
  readonly dialect = 'postgres'
  private readonly client: PgClient
  private readonly connection: Connection
  private readonly inTx: boolean // the handle that `transaction` / `beginTransaction` gave
  private readonly binary: boolean

  constructor(client: PgClient, connection: Connection, inTx: boolean, binary: boolean) {
    this.client = client
    this.connection = connection
    this.inTx = inTx
    this.binary = binary
  }

  // The root handle may run statements while no transaction is open, a tx only while its own transaction is.
  private check(): void {
    if (this.connection.tx === (this.inTx ? this : undefined)) return
    throw transactionError(this.inTx ? ENDED : OPEN)
  }

  private send(text: string, params: readonly SqlValue[], signal?: AbortSignal): Promise<PgResult> {
    if (this.binary) {
      return this.client.query(
        signal === undefined
          ? { text, values: params, rowMode: 'array', binary: true }
          : { text, values: params, rowMode: 'array', binary: true, signal },
      )
    }
    return this.client.query(
      signal === undefined
        ? { text, values: params, rowMode: 'array', types: pgTypes }
        : { text, values: params, rowMode: 'array', types: pgTypes, signal },
    )
  }

  async all(q: Query, params: readonly SqlValue[], options?: QueryOptions): Promise<SqlOutput[][]> {
    options?.signal?.throwIfAborted()
    this.check()
    const result = await this.send(q.text, params, options?.signal)
    const out: SqlOutput[][] = []
    for (const row of result.rows) {
      if (!Array.isArray(row)) throw rowsError(q, 'the database gave a row that is not an array')
      out.push(row)
    }
    return out
  }

  async one(q: Query, params: readonly SqlValue[], options?: QueryOptions): Promise<SqlOutput[] | undefined> {
    const rows = await this.all(q, params, options)
    if (rows.length > 1) throw rowsError(q, 'a statement annotated @one gave a second row')
    return rows[0]
  }

  async run(q: Query, params: readonly SqlValue[], options?: QueryOptions): Promise<{ changes: number }> {
    options?.signal?.throwIfAborted()
    this.check()
    const result = await this.send(q.text, params, options?.signal)
    if (typeof result.rowCount !== 'number') throw rowsError(q, 'the database gave no count of changes')
    return { changes: result.rowCount }
  }

  async transaction<T>(body: (tx: PgDb) => Promise<T>, options?: QueryOptions): Promise<T> {
    options?.signal?.throwIfAborted()
    this.check()
    if (this.inTx) throw transactionError(OPEN)
    const tx = new PgHandle(this.client, this.connection, true, this.binary)
    this.connection.tx = tx
    try {
      await this.send('BEGIN', [], options?.signal)
      let result: T
      try {
        result = await body(tx)
      } catch (e) {
        await this.send('ROLLBACK', []).catch(() => undefined) // the error of the body is the one to report, also when the connection is gone
        throw e
      }
      const done = await this.send('COMMIT', [], options?.signal)
      if (done.command !== 'COMMIT') throw transactionError(ABORTED)
      return result
    } finally {
      this.connection.tx = undefined
    }
  }

  async beginTransaction(options?: QueryOptions | AbortSignal): Promise<PgTx> {
    const signal = signalOf(options)
    signal?.throwIfAborted()
    this.check()
    if (this.inTx) throw transactionError(OPEN)
    const tx = new PgHandle(this.client, this.connection, true, this.binary)
    this.connection.tx = tx
    try {
      await this.send('BEGIN', [], signal)
    } catch (e) {
      this.connection.tx = undefined
      throw e
    }
    return tx
  }

  async commit(options?: QueryOptions): Promise<void> {
    options?.signal?.throwIfAborted()
    if (!this.inTx) throw transactionError(ENDED)
    this.check()
    try {
      const done = await this.send('COMMIT', [], options?.signal)
      if (done.command !== 'COMMIT') throw transactionError(ABORTED)
    } finally {
      if (this.connection.tx === this) this.connection.tx = undefined
    }
  }

  async rollback(options?: QueryOptions): Promise<void> {
    options?.signal?.throwIfAborted()
    if (!this.inTx) throw transactionError(ENDED)
    this.check()
    try {
      await this.send('ROLLBACK', [], options?.signal)
    } finally {
      if (this.connection.tx === this) this.connection.tx = undefined
    }
  }

  async [Symbol.asyncDispose](): Promise<void> {
    if (!this.inTx || this.connection.tx !== this) return
    try {
      await this.send('ROLLBACK', []).catch(() => undefined)
    } finally {
      if (this.connection.tx === this) this.connection.tx = undefined
    }
  }
}

// One handle for each client: the guard of `transaction` is the state that a handle and its tx share, so two handles on one client do not share it.
export function postgres(client: PgClient, options?: PostgresOptions): PgDb {
  return new PgHandle(client, { tx: undefined }, false, options?.binary ?? client.binaryMode === true)
}
