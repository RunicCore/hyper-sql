/// <reference lib="esnext.disposable" />
// What SQLite and Postgres take and give, and the statement a generated function runs (spec #runtime). Types only: the SQLite
// signatures are the exact ones of node:sqlite and of the HyperTS sys SQLite module, so a native build can check them; the
// Postgres ones are the part of the pg client that the adapter calls (src/runtime/postgres.ts).

export type SqlValue = null | number | bigint | string | ArrayBufferView
export type SqlOutput = null | number | bigint | string | Uint8Array | boolean | Date

// A value of a row by position: undefined when the row has no such column (a row shorter than the statement says).
export type Cell = SqlOutput | undefined

// Per-call execution options accepted by SqlDb and PgDb methods.
export interface QueryOptions {
  readonly signal?: AbortSignal
}

// Adapter options for `postgres(client, options)`.
export interface PostgresOptions {
  readonly binary?: boolean
}

// What SQLite knows of a result column besides its name; null for an expression.
export interface SqliteColumn {
  readonly column: string | null
  readonly database: string | null
  readonly name: string
  readonly table: string | null
  readonly type: string | null
}

export interface SqliteStatement {
  columns(): SqliteColumn[]
  all(...params: SqlValue[]): ({ [name: string]: SqlOutput } | SqlOutput[])[]
  run(...params: SqlValue[]): { changes: number | bigint; lastInsertRowid: number | bigint }
  setReadBigInts(enabled: boolean): void
  setReturnArrays(enabled: boolean): void
  dispose?(): void
  [Symbol.dispose]?(): void
}

// A statement as the run time sends it: the name of its file (or of its `#name`) for a message, the SQL text with ?n/$n parameters,
// whether it writes data or acquires row locks (emitted at build time from the SQL AST or `-- @write`), and whether SQLite needs
// 64-bit bigint reads (omitted or true when any output column is bigint or untyped ANY/scalar; false for the unboxed number fast path).
export interface Query {
  readonly name: string
  readonly text: string
  readonly writes: boolean
  readonly readBigInts?: boolean
}

// What a database must have for the adapter (the part of node:sqlite's DatabaseSync that a query function uses).
export interface SqliteHandle {
  prepare(sql: string): SqliteStatement
}

// The handle that a generated query function takes: what the adapter gives (spec #portable). All rows are arrays of
// values in column order. Disposing clears cached prepared statements (finalizing them when supported) without closing the caller-owned database.
export interface SqlDb extends Disposable {
  readonly dialect: 'sqlite' // tells the two handles apart where a function takes either (`unchecked`)
  // Every row of the statement.
  all(q: Query, params: readonly SqlValue[], options?: QueryOptions): SqlOutput[][]
  // The one row of a statement annotated @one; a second row throws.
  one(q: Query, params: readonly SqlValue[], options?: QueryOptions): SqlOutput[] | undefined
  // A statement annotated @exec.
  run(q: Query, params: readonly SqlValue[], options?: QueryOptions): { changes: number; lastInsertRowid: number | bigint }
  [Symbol.dispose](): void
}

// The handle that a generated Postgres query function takes: what `postgres(client)` gives. The same three calls, asynchronous, and a
// statement has no row id: @exec gives the count of rows that the command changed. `transaction` runs `body` between BEGIN and COMMIT on
// the one client and gives it `tx`, a handle of this same type, so a generated function runs inside or outside a transaction.
export interface PgDb extends AsyncDisposable {
  readonly dialect: 'postgres'
  all(q: Query, params: readonly SqlValue[], options?: QueryOptions): Promise<SqlOutput[][]>
  one(q: Query, params: readonly SqlValue[], options?: QueryOptions): Promise<SqlOutput[] | undefined>
  run(q: Query, params: readonly SqlValue[], options?: QueryOptions): Promise<{ changes: number }>
  // COMMIT when `body` returns, ROLLBACK and the same error when it throws. A call while a transaction is open on the client is refused.
  transaction<T>(body: (tx: PgDb) => Promise<T>, options?: QueryOptions): Promise<T>
  // Opens an explicit transaction handle usable with `await using tx = await db.beginTransaction()`: rolls back automatically on scope exit if uncommitted.
  beginTransaction(options?: QueryOptions | AbortSignal): Promise<PgTx>
  [Symbol.asyncDispose](): Promise<void>
}

// An explicit AsyncDisposable transaction handle returned by `PgDb.beginTransaction`.
export interface PgTx extends PgDb {
  commit(options?: QueryOptions): Promise<void>
  rollback(options?: QueryOptions): Promise<void>
}

// The type parsers that the adapter hands to the client (the `types` of pg's query config): the function that turns the text of a value of
// type `oid` into the cell that the reads take.
export interface PgTypeParsers {
  getTypeParser(oid: number, format: string): (text: string) => number | string
}

// The query config of the pg client that the adapter sends: text with $n marks, the values, rows as arrays, and either text type parsers or binary mode.
export interface PgQuery {
  readonly text: string
  readonly values: readonly SqlValue[]
  readonly rowMode: 'array'
  readonly types?: PgTypeParsers
  readonly binary?: boolean
  readonly signal?: AbortSignal
}

export interface PgResult {
  readonly rows: (SqlOutput[] | { [name: string]: SqlOutput })[]
  readonly rowCount: number | null // the rows that a command changed or a select gave; null for a command that has none
  readonly command: string // the command that the server ran: 'SELECT', 'INSERT', 'COMMIT', or 'ROLLBACK' for a COMMIT of a transaction that a failed statement aborted
}

// What a Postgres client must have for the adapter: one connection (not a pool, so a transaction stays on it) with pg's query call.
export interface PgClient {
  readonly binaryMode?: boolean
  query(config: PgQuery): Promise<PgResult>
}
