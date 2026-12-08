# @exprtlabs/hyper-sql API Reference

Complete public API reference for `@exprtlabs/hyper-sql` runtime adapters, generated query functions, columnar decoding, dynamic SQL, error codes, CLI commands, `tsconfig.json` options, and SQL annotations.

## Table of Contents

1. [Package Entrypoints](#1-package-entrypoints)
2. [Runtime Adapters & Options](#2-runtime-adapters--options)
3. [Generated Query Functions & `Query` Metadata](#3-generated-query-functions--query-metadata)
4. [Columnar Batch Decoding (`decodeColumns`)](#4-columnar-batch-decoding-decodecolumns)
5. [Dynamic Runtime SQL (`unchecked`)](#5-dynamic-runtime-sql-unchecked)
6. [Error Classes & Error Code Catalog](#6-error-classes--error-code-catalog)
7. [CLI (`hyper-sql pull` & `hyper-sql emit`)](#7-cli-hyper-sql-pull--hyper-sql-emit)
8. [Configuration (`tsconfig.json` `contentMappers`)](#8-configuration-tsconfigjson-contentmappers)
9. [SQL Annotations & Dynamic SQL Blocks](#9-sql-annotations--dynamic-sql-blocks)

## 1. Package Entrypoints

| Subpath | Purpose |
| --- | --- |
| `@exprtlabs/hyper-sql` | Runtime adapters (`sqlite`, `postgres`, `pgTypes`), `unchecked`, `decodeColumns`, error classes (`SqlDecodeError`, `SqlParamError`, `SqlTransactionError`), typed read/bind helpers, and runtime TypeScript interfaces (`SqlDb`, `PgDb`, `PgTx`, `Query`, `QueryOptions`, `PostgresOptions`, `PgClient`, `SqliteHandle`, `ColumnBatch`, etc.). |
| `@exprtlabs/hyper-sql/check` | Type-only helper module imported by generated `.sql` modules (`Problem`, `Fits`, `Proves`, `Takes`, `Checked`, `Guards`, plus `SqlDb`, `PgDb`, `QueryOptions`, `SqlValue`). Emits zero runtime code. |
| `@exprtlabs/hyper-sql/register` | Node 24+ module loader hook for running `.sql` imports directly without a build step: `node --import @exprtlabs/hyper-sql/register app.ts`. |

The package has zero production dependencies and imports no database driver—you pass your own driver instance into `sqlite(...)` or `postgres(...)`.

## 2. Runtime Adapters & Options

### `sqlite(db: SqliteHandle): SqlDb`

Wraps any `DatabaseSync`-compatible handle (such as Node's built-in `node:sqlite` or a compatible native SQLite handle) into a synchronous `SqlDb`.

```ts
import { DatabaseSync } from 'node:sqlite'
import { sqlite } from '@exprtlabs/hyper-sql'
import { bookByIsbn, deleteBook } from './src/books.sql'

const raw = new DatabaseSync('app.db')
using db = sqlite(raw)

const book = bookByIsbn(db, { isbn: '978-0-00-000001-7' })
const { changes, lastInsertRowid } = deleteBook(db, { isbn: '978-0-00-000001-7' })
```

Key behaviors:
- **`Disposable` (`[Symbol.dispose]()`):** Finalizes and clears cached prepared statements without closing the caller-owned `DatabaseSync` handle.
- **Bounded LRU prepared statement cache:** Maintains a bounded 512-entry LRU cache per read mode (`readBigInts: false` and `readBigInts: true`). Evicted statements are finalized cleanly.
- **Selective unboxed-integer fast path (`readBigInts: false`):** Queries with no `bigint` or `ANY` output columns emit `readBigInts: false` so SQLite returns unboxed JavaScript `number` values. If a row unexpectedly contains an integer outside JavaScript's safe integer range (±2⁵³), `sqlite(...)` transparently falls back to `setReadBigInts(true)` so decoding still throws `SqlDecodeError` instead of silently losing precision.
- **Cancellation (`QueryOptions.signal`):** Checks `options?.signal?.throwIfAborted()` before executing `all`, `one`, or `run`.

```ts
export interface SqliteHandle {
  prepare(sql: string): SqliteStatement
}

export interface SqlDb extends Disposable {
  readonly dialect: 'sqlite'
  all(q: Query, params: readonly SqlValue[], options?: QueryOptions): SqlOutput[][]
  one(q: Query, params: readonly SqlValue[], options?: QueryOptions): SqlOutput[] | undefined
  run(q: Query, params: readonly SqlValue[], options?: QueryOptions): { changes: number; lastInsertRowid: number | bigint }
  [Symbol.dispose](): void
}
```

### `postgres(client: PgClient, options?: PostgresOptions): PgDb`

Wraps a single Postgres connection (such as `pg.Client` or a client checked out from `pg.Pool`) into an asynchronous `PgDb`.

```ts
import pg from 'pg'
import { postgres } from '@exprtlabs/hyper-sql'
import { addBooking, flightByNumber } from './src/flights.sql'

const client = new pg.Client()
await client.connect()
const db = postgres(client)

const flight = await flightByNumber(db, { number: 'KX101' })

// Scoped transaction callback: commits on return, rolls back on throw
const booked = await db.transaction(async (tx) => {
  return addBooking(tx, { id: 1, flight: 'KX101', passenger: 'Ana' })
})

// Explicit AsyncDisposable transaction handle: rolls back on scope exit if uncommitted
{
  await using tx = await db.beginTransaction()
  await addBooking(tx, { id: 2, flight: 'KX101', passenger: 'Ben' })
  await tx.commit()
}
```

Key behaviors:
- **`PostgresOptions` (`{ binary?: boolean }`):** Pass `{ binary: true }`—or pass a client exposing `binaryMode: true`—to send binary-format array queries without text `getTypeParser` overrides. Native `number`, `bigint`, `boolean`, `Date`, `Uint8Array`, and `string` cells decode directly.
- **`pgTypes` (`PgTypeParsers`):** Exported type-parser object passed automatically by `postgres(client)` in text mode so `int8`, `numeric`, and date/timestamp columns arrive in the exact format hyper-sql's decoders expect.
- **Transactions (`transaction` & `beginTransaction`):**
  - `db.transaction(body, options?)` sends `BEGIN`, passes a scoped `tx: PgDb`, sends `COMMIT` on return, or sends `ROLLBACK` and rethrows on error.
  - `db.beginTransaction(options?): Promise<PgTx>` opens an explicit `AsyncDisposable` transaction handle with `tx.commit(options?)` and `tx.rollback(options?)`. Exiting the `await using` block without committing rolls the transaction back automatically.
  - Calling `db` directly while a transaction is open, reusing `tx` after it ends, nesting `transaction()`/`beginTransaction()`, or swallowing a failed statement inside a transaction throws `SqlTransactionError`.
- **`AsyncDisposable` (`[Symbol.asyncDispose]()`):** `PgDb` and `PgTx` implement `AsyncDisposable`. Disposing an active `PgTx` sends `ROLLBACK` and releases the connection guard; disposing the root handle is a no-op so caller-owned connections remain open.

```ts
export interface PostgresOptions {
  readonly binary?: boolean
}

export interface PgDb extends AsyncDisposable {
  readonly dialect: 'postgres'
  all(q: Query, params: readonly SqlValue[], options?: QueryOptions): Promise<SqlOutput[][]>
  one(q: Query, params: readonly SqlValue[], options?: QueryOptions): Promise<SqlOutput[] | undefined>
  run(q: Query, params: readonly SqlValue[], options?: QueryOptions): Promise<{ changes: number }>
  transaction<T>(body: (tx: PgDb) => Promise<T>, options?: QueryOptions): Promise<T>
  beginTransaction(options?: QueryOptions | AbortSignal): Promise<PgTx>
  [Symbol.asyncDispose](): Promise<void>
}

export interface PgTx extends PgDb {
  commit(options?: QueryOptions): Promise<void>
  rollback(options?: QueryOptions): Promise<void>
}
```

### Native & Node Postgres with `hyper-pg/sql`

`createPgSqlDb` from `hyper-pg/sql` returns a `PgSqlDatabase` that is structurally compatible with `PgDb` and works directly with generated Postgres query functions—both on Node 24+ and in HyperTS native builds—without installing `pg`:

```ts
import { PgPool } from 'hyper-pg'
import { createPgSqlDb } from 'hyper-pg/sql'
import { flightByNumber } from './src/flights.sql'

const pool = new PgPool({ url: process.env.DATABASE_URL })
const db = createPgSqlDb(pool)
const flight = await flightByNumber(db, { number: 'KX101' })
```

Note: `createPgSqlDb` currently enforces `timestamptzMode: 'date'` on the underlying pool, so queries selecting `timestamptz` columns through `hyper-pg/sql` should enable `"types": { "timestamp": "Date" }` (or annotate those columns `-- @type Date`).

## 3. Generated Query Functions & `Query` Metadata

Every `.sql` statement compiles into a typed function plus `Params` and `Row` interfaces:

```ts
// SQLite (synchronous)
function queryName(db: SqlDb, params: QueryNameParams, options?: QueryOptions): QueryNameRow[]

// Postgres (asynchronous)
function queryName(db: PgDb, params: QueryNameParams, options?: QueryOptions): Promise<QueryNameRow[]>
```

- Always pass a parameter object—even `{}` for statements with no parameters.
- Pass `options?: QueryOptions` (`{ signal?: AbortSignal }`) as the optional third argument to forward cancellation signals to `db.all`, `db.one`, or `db.run`.
- Return type depends on the statement annotation:
  - `-- @many` (default for `SELECT` and `RETURNING`): `Row[]` (or `readonly Row[]` when boolean flags change the row shape).
  - `-- @one`: `Row | undefined` (throws `SqlDecodeError` if more than one row is returned; `SELECT` only).
  - `-- @exec` (default for write statements without `RETURNING`): `{ changes: number; lastInsertRowid: number | bigint }` on SQLite, `{ changes: number }` on Postgres.

### `Query` & `QueryOptions`

```ts
export interface QueryOptions {
  readonly signal?: AbortSignal
}

export interface Query {
  readonly name: string
  readonly text: string
  readonly writes: boolean
  readonly readBigInts?: boolean
}
```

| Field | Meaning |
| --- | --- |
| `name` | Statement identifier (`path` or `path#name`) used in runtime error messages. |
| `text` | Pre-numbered SQL text (`?1…` on SQLite, `$1…` on Postgres). |
| `writes` | `true` for DML statements, DML CTEs, Postgres row-locking `SELECT ... FOR [NO KEY] UPDATE` / `FOR [KEY] SHARE` (including nested sub-`SELECT`s), or any statement annotated with `-- @write`. Routing adapters can use this flag to direct reads to replicas and writes/locks to primary. |
| `readBigInts` | Emitted as `false` on SQLite queries with no `bigint` or `ANY` output columns to enable the unboxed `number` fast path; omitted (default `true`) otherwise. |

## 4. Columnar Batch Decoding (`decodeColumns`)

Decodes array-mode rows (`SqlOutput[][]`) directly into typed arrays with optional null bitmaps (`Uint8Array`, `1` = `NULL`, `0` = present) and zero per-row object allocations.

```ts
export type ColumnKind = 'f64' | 'f32' | 'i32' | 'u32' | 'u8' | 'i64' | 'bool' | 'str'

export interface ColumnSpec {
  readonly name: string
  readonly kind: ColumnKind
  readonly nullable?: boolean
}

export type DecodedColumn =
  | { readonly name: string; readonly kind: 'f64'; readonly data: Float64Array; readonly nulls: Uint8Array | undefined }
  | { readonly name: string; readonly kind: 'f32'; readonly data: Float32Array; readonly nulls: Uint8Array | undefined }
  | { readonly name: string; readonly kind: 'i32'; readonly data: Int32Array; readonly nulls: Uint8Array | undefined }
  | { readonly name: string; readonly kind: 'u32'; readonly data: Uint32Array; readonly nulls: Uint8Array | undefined }
  | { readonly name: string; readonly kind: 'u8'; readonly data: Uint8Array; readonly nulls: Uint8Array | undefined }
  | { readonly name: string; readonly kind: 'i64'; readonly data: BigInt64Array; readonly nulls: Uint8Array | undefined }
  | { readonly name: string; readonly kind: 'bool'; readonly data: Uint8Array; readonly nulls: Uint8Array | undefined }
  | { readonly name: string; readonly kind: 'str'; readonly data: string[]; readonly nulls: Uint8Array | undefined }

export interface ColumnBatch {
  readonly length: number
  readonly columns: readonly DecodedColumn[]
}

export function decodeColumns(
  rows: readonly (readonly SqlOutput[])[],
  specs: readonly ColumnSpec[],
  q?: Query,
): ColumnBatch
```

Example:

```ts
import { decodeColumns } from '@exprtlabs/hyper-sql'

const q = { name: 'metrics', text: 'SELECT id, score, active, tag FROM metrics', writes: false }
const rows = db.all(q, [])
const batch = decodeColumns(
  rows,
  [
    { name: 'id', kind: 'i64' },
    { name: 'score', kind: 'f64', nullable: true },
    { name: 'active', kind: 'bool' },
    { name: 'tag', kind: 'str' },
  ],
  q,
)
// batch.length === rows.length
// batch.columns[0].data is BigInt64Array; batch.columns[1].nulls is Uint8Array
```

## 5. Dynamic Runtime SQL (`unchecked`)

For queries whose table name, column list, or full SQL string is only known at runtime, `unchecked` executes the SQL against a `SqlDb` or `PgDb` and validates every returned row through your `decode` function:

```ts
export type DecodeRow<Row> = (cells: readonly SqlOutput[], q: Query) => Row

export function unchecked<Row>(
  db: SqlDb,
  text: string,
  params: readonly SqlValue[],
  decode: DecodeRow<Row>,
  options?: QueryOptions,
): Row[]

export function unchecked<Row>(
  db: PgDb,
  text: string,
  params: readonly SqlValue[],
  decode: DecodeRow<Row>,
  options?: QueryOptions,
): Promise<Row[]>
```

Any error thrown inside `decode` is wrapped in `SqlDecodeError` (with the original error preserved as `cause`) if it is not already a `SqlDecodeError`.

```ts
import { int, text, unchecked } from '@exprtlabs/hyper-sql'

interface CountRow {
  readonly label: string
  readonly n: number
}

const rows = unchecked<CountRow>(
  db,
  `SELECT ${column} AS label, count(*) AS n FROM ${table} GROUP BY 1`,
  [],
  (r, q) => ({ label: text(r[0], q, 'label'), n: int(r[1], q, 'n') }),
  { signal: controller.signal },
)
```

## 6. Error Classes & Error Code Catalog

### Runtime Error Classes

| Class | Thrown when |
| --- | --- |
| `SqlDecodeError` | A database cell does not match the expected type, an integer exceeds JavaScript's safe range (±2⁵³) without `-- @type bigint`, a `-- @one` query returns 2+ rows, or a custom `unchecked` decoder fails. |
| `SqlParamError` | A bound parameter fails runtime validation before execution (unsafe `int8` number, invalid `Date`, failed JSON check, `null` passed to an `/*if :p*/` filter, or `undefined` passed to an active optional `SET`/`INSERT` item). |
| `SqlTransactionError` | A Postgres transaction guard is violated (using `db` while a transaction is open, reusing a finished `tx`, nesting transactions, or committing a transaction aborted by a swallowed statement error). |

### Build & Pull Error Code Families (`HSQL1001`–`HSQL9008`)

Mapper errors appear in TypeScript as `Problem<"HSQLxxxx: ...">` diagnostics anchored to the SQL location. Option errors (`HSQL9001`–`HSQL9008`) are reported with the `HSQL` diagnostic source on `tsconfig.json`.

| Range | Family | Covers |
| --- | --- | --- |
| `HSQL1001`–`HSQL1003` | Lock | Missing, unreadable, or stale `sql.lock` |
| `HSQL2001`–`HSQL2003` | Lexer | Unclosed strings, quoted names, or block comments |
| `HSQL3001`–`HSQL3021` | Annotations | `-- @name`, `-- @one`/`@many`/`@exec`, `-- @write`, `-- @param`, `-- @col`, `-- @import`, `-- @type` |
| `HSQL4001`–`HSQL4007` | SQL shape | Statement outline, brackets, `WITH`, `FROM`, joins, `MERGE` |
| `HSQL5001`–`HSQL5005` | Typing | `NATURAL JOIN`, `USING`, ambiguous/duplicate columns, unresolvable `*` |
| `HSQL6001`–`HSQL6010` | Needs annotation | Columns or parameters whose types require `-- @col` or `-- @param` |
| `HSQL7001`–`HSQL7030` | Dynamic parts | `/*if*/`, `/*on*/`/`/*off*/`, `/*sort*/`, and `/*end*/` blocks |
| `HSQL8001`–`HSQL8010` | Pull | Schema, `STRICT`, database prepare errors, `DATABASE_URL`, Postgres parameter types |
| `HSQL9001`–`HSQL9008` | Options | `contentMappers` options in `tsconfig.json` |

## 7. CLI (`hyper-sql pull` & `hyper-sql emit`)

```sh
hyper-sql pull [--check] [-p tsconfig.json]
hyper-sql emit [--extensionless] [-p tsconfig.json]
```

- **`hyper-sql pull`:** Loads `schema.sql` into a scratch database (`:memory:` on SQLite; a rolled-back transaction against `DATABASE_URL` on Postgres), prepares every statement without executing it, and writes `sql.lock`. Pass `--check` in CI to exit `0` when fresh or `1` when stale without modifying files. Exit codes: `0` success, `1` schema/query/lock/config error, `2` invalid CLI arguments.
- **`hyper-sql emit`:** Generates a `.sql.gen.ts` module next to every `.sql` file (including `schema.sql`) for bundlers, test runners, or compilers without TypeScript 7.1 content-mapper support. Unchanged `.sql.gen.ts` files are skipped to preserve file mtimes, and stale `.sql.gen.ts` files whose source `.sql` files were deleted are removed automatically. Pass `--extensionless` to emit schema imports without the `.ts` suffix for extensionless ESM/bundler setups.

## 8. Configuration (`tsconfig.json` `contentMappers`)

```json
{
  "compilerOptions": {
    "contentMappers": [
      {
        "package": "@exprtlabs/hyper-sql",
        "extensions": [".sql"],
        "options": {
          "dialect": "postgres",
          "schema": "db/schema.sql",
          "lock": "sql.lock",
          "columnCase": "camel",
          "types": {
            "int8": "bigint",
            "timestamp": "string"
          }
        }
      }
    ]
  },
  "include": ["src", "db/schema.sql"]
}
```

| Option | Type | Default | Description |
| --- | --- | --- | --- |
| `dialect` | `"sqlite" \| "postgres"` | *(required)* | Target SQL dialect. |
| `schema` | `string` | `"db/schema.sql"` | Path to the schema DDL file. |
| `lock` | `string` | `"sql.lock"` | Path to the lock file. |
| `sqliteStrict` | `boolean` | `true` | Rejects non-`STRICT` SQLite tables when `true`; set `false` to allow them. |
| `columnCase` | `"preserve" \| "camel"` | `"preserve"` | Converts `snake_case` output column names into `camelCase` properties on generated `Row` types when `"camel"` (reports a duplicate-column error on collisions). |
| `types` | `{ int8?: "bigint" \| "number"; timestamp?: "string" \| "Date" }` | `{ int8: "bigint", timestamp: "string" }` | Postgres project-wide overrides for `int8` (including `count(*)`) and `timestamp`/`timestamptz`. Accepted and ignored on SQLite. |

## 9. SQL Annotations & Dynamic SQL Blocks

### Query & Schema Annotations

| Annotation | Location | Meaning |
| --- | --- | --- |
| `-- @name fn` | Query file | Starts a named statement exported as `fn` (`FnParams`, `FnRow`). |
| `-- @one` | Query file | Returns `Row \| undefined` (throws on 2+ rows; `SELECT` only). |
| `-- @many` | Query file | Returns `Row[]` (default for `SELECT` and `RETURNING`). |
| `-- @exec` | Query file | Returns `{ changes, lastInsertRowid }` (SQLite) or `{ changes }` (Postgres). |
| `-- @write` | Query file | Sets `Query.writes = true` explicitly (e.g., a `SELECT` calling a volatile function). DML statements, DML CTEs, and Postgres `FOR [NO KEY] UPDATE` / `FOR [KEY] SHARE` queries set `writes: true` automatically. |
| `-- @param p: T` | Query file | Declares or narrows parameter `:p` as TypeScript type `T`. |
| `-- @col c: T` | Query file | Declares or narrows output column `c` as TypeScript type `T` (checked at runtime). |
| `-- @import { T } from './x.ts'` | Query file | Imports a TypeScript type used by annotations in the file. |
| `-- @type T [check fn] [from './x.ts']` | `schema.sql` | Types a table or view column across all queries (branded types, literal unions, SQLite `boolean`/`bigint`, Postgres `int8`→`number` or `timestamptz`→`Date`, or JSON with a runtime type guard). |

### Dynamic SQL Blocks

Written as non-nested SQL block comments so `.sql` files stay valid SQL; `hyper-sql pull` verifies every valid combination:

```sql
-- @name searchBooks
SELECT isbn, title
  /*on :withStock*/, stock /*end*/
FROM books
WHERE 1 = 1
  /*if :author*/ AND author = :author /*end*/
ORDER BY /*sort :order title = title ASC | newest = published_year DESC*/ title ASC /*end*/
```

| Block | Behavior |
| --- | --- |
| `/*if :p*/ AND ... /*end*/` | Optional `WHERE`/`HAVING` condition (`p?` non-null), optional `UPDATE SET` item (`null` sets SQL `NULL`), or optional single-row `INSERT` column/value (column must be nullable or have a `DEFAULT`). |
| `/*on :f*/ ... /*end*/`, `/*off :f*/ ... /*end*/` | Boolean flag `f?: boolean` (up to 3 flags per statement). Generates typed overloads when flags change output columns. |
| `/*sort :p a = x \| b = y*/ x /*end*/` | Type-safe `ORDER BY` union (`p?: 'a' \| 'b'`); the body must match the first choice. |
