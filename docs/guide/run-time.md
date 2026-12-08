# Runtime

Every generated query function accepts a [database handle](./call-a-query) wrapping your own driver:

```ts
const db = sqlite(new DatabaseSync('app.db'))   // SQLite
const db = postgres(client)                     // Postgres
```

hyper-sql doesn't bundle or import any database driver—you pass in whatever driver instance your app already uses.

<figure class="hs-diagram" v-pre>
<!--@include: ../diagrams/runtime-flow.svg-->
  <figcaption>Every call skips query-builder AST work, reads rows in array mode, and checks each cell before returning typed objects.</figcaption>
</figure>

## SQLite

`sqlite(raw)` accepts any `DatabaseSync`-compatible database, such as Node's built-in `node:sqlite`. Queries execute synchronously. Under the hood, the handle keeps a bounded 512-entry LRU cache of prepared statements per read mode (finalizing evicted statements cleanly) and reads rows in array mode for minimal overhead.

SQLite `INTEGER` columns map to JavaScript `number` by default. For queries with no `bigint` or `ANY` output columns, the mapper emits `readBigInts: false` so SQLite returns unboxed `number`s on the fast path; if a row unexpectedly holds an integer outside JavaScript's safe integer range (±2⁵³), the adapter transparently falls back to `setReadBigInts(true)` so decoding still throws `SqlDecodeError` instead of silently losing precision. For 64-bit integers, add `-- @type bigint` on the column in `schema.sql`. See [bigint](../playground/#preset=sqlite/bigint){target="_self"}.

`SqlDb` implements `Disposable` (`[Symbol.dispose]()`), finalizing and clearing its cached prepared statements without closing your caller-owned database. Both generated query functions and `unchecked()` forward an optional `options?: QueryOptions` (`{ signal?: AbortSignal }`) to `all`, `one`, and `run`.

## Postgres

`postgres(client, options?)` accepts any client implementing `pg`'s `query({ text, values, rowMode: 'array', types })` signature, including `pg.Client` and binary-capable clients. For native or Node Postgres without `pg`, `createPgSqlDb` from `hyper-pg/sql` provides a `PgDb`-compatible handle directly. Queries return promises.

In text mode, hyper-sql passes custom type parsers to your driver so values arrive in the exact format the [mapper](./#how-it-works) expects:

- `int8` decodes to `bigint` (unless you configure `"int8": "number"`).
- `numeric` stays an exact `string` straight from Postgres.
- Dates and timestamps stay raw `string`s unless you enable `"timestamp": "Date"`.

Pass `{ binary: true }` (or a client exposing `binaryMode: true`) to send binary-format array queries without text `getTypeParser` overrides; native `number`, `bigint`, `boolean`, `Date`, `Uint8Array`, and `string` cells decode directly.

All `PgDb` methods accept `{ signal?: AbortSignal }`, and `beginTransaction(options?)` returns an `AsyncDisposable` transaction handle (`PgTx`) that automatically rolls back on scope exit if uncommitted:

```ts
await using tx = await db.beginTransaction()
await transferFunds(tx, { from: 1n, to: 2n, amount: 50 })
await tx.commit()
```

See [Transactions in Postgres](./call-a-query#transactions-in-postgres) for `db.transaction(...)`.

## Columnar batch decoding

For analytics workloads, `decodeColumns(rows, specs)` decodes `SqlOutput[][]` directly into typed arrays (`Float64Array`, `Float32Array`, `Int32Array`, `Uint32Array`, `Uint8Array`, `BigInt64Array`, `string[]`) with optional null bitmaps and zero per-row object allocations:

```ts
import { decodeColumns } from '@exprtlabs/hyper-sql'

const batch = decodeColumns(rows, [
  { name: 'id', kind: 'i64' },
  { name: 'score', kind: 'f64', nullable: true },
  { name: 'active', kind: 'bool' },
])
```

## Running in Node

Node 24+ strips TypeScript types natively, so you can run your `.ts` entry point directly with hyper-sql's module loader hook:

```sh
node --import @exprtlabs/hyper-sql/register main.ts
```

The hook intercepts `.sql` imports and compiles them using the same logic as the TypeScript content mapper. It locates your project by walking up from the imported `.sql` file to the nearest `tsconfig.json` containing a hyper-sql `contentMappers` entry. Make sure your [lock file](./lock-file) is present and up to date.

Use `tsc --runExternalCode` to type-check the same project.

Be sure to install `@types/node` as a dev dependency and set `"types": ["node"]` in `tsconfig.json`; otherwise imports like `node:fs` and `node:sqlite` will fail with `TS2591`.

## Tools without content mapper support

If you're using a bundler, test runner, or compiler that doesn't support TypeScript 7.1 content mappers yet, run `hyper-sql emit` (or `hyper-sql emit --extensionless` to drop `.ts` suffixes from schema imports for extensionless ESM/bundler setups). It writes a `.sql.gen.ts` file alongside every `.sql` file—skipping unchanged files to preserve mtimes and removing stale generated files—so any standard TypeScript tool can import and check them. See [CLI](/reference/cli).

## Runtime validation

Every generated query validates each cell it reads against the types recorded in `sql.lock`. If the database returns an unexpected type at runtime, hyper-sql throws `SqlDecodeError` naming both the query and the column.

Queries run through `unchecked<Row>(db, text, params, decode, options?)` are also validated through the decoder you provide and forward `options?: QueryOptions` (`{ signal?: AbortSignal }`) to the underlying handle. See [Dynamic SQL at runtime](./query-files#dynamic-sql-at-runtime).

## Performance characteristics

hyper-sql is designed to stay close to raw driver speed without sacrificing type safety:

- **Zero query-builder overhead:** Static queries compile to pre-numbered SQL strings at build time, and dynamic queries (`/*if*/`, `/*on*/`, `/*sort*/`) cache each rendered combination once on first use.
- **Prepared statement caching (SQLite):** Each SQL string is prepared once per `sqlite(...)` handle in a bounded 512-entry LRU cache per read mode (finalizing evicted statements cleanly) and reused synchronously with no `Promise` overhead.
- **Array-mode decoding:** Both SQLite (`setReturnArrays(true)`) and Postgres (`rowMode: 'array'`) skip driver-side object construction, letting generated decoders unpack fixed indices (`r[0]`, `r[1]`, …) into monomorphic object literals.
- **Single-query SQL patterns:** Native typing for nested `json_agg` / `json_group_array` rows, list parameters, bulk `unnest` inserts, and `MERGE` helps eliminate N+1 round-trips.
- **Native-ready:** Zero production dependencies and reflection-free generated code compile cleanly under HyperTS strict mode as well as Node 24+.
