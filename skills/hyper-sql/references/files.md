# Query files and annotations

All paths below are relative to the project root. Every linked example includes `schema.sql`, `src/*.sql`, a `main.ts` calling the queries, and `expected.txt` showing its output.

## One statement or several

A file with a single statement derives its exported names from the filename: `src/book-by-isbn.sql` exports `bookByIsbn`, `BookByIsbnParams`, and `BookByIsbnRow`. See [one statement in a file](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/one-statement/main.ts).

A file can also contain multiple statements. Prefix each one with `-- @name x` to export a function named `x`. Annotations apply to the `-- @name` directly above them; placing SQL or an annotation before the first `-- @name` is an error. See [named statements](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/named-statements/main.ts).

## Annotations

Annotations are SQL comment lines of the form `-- @tag ...`. Unused or redundant annotations are always errors—hyper-sql never silently ignores them.

| Annotation | Meaning |
|---|---|
| `-- @one` | Returns `Row \| undefined` and throws if a second row is returned. Not allowed on `INSERT`, `UPDATE`, or `DELETE` (even single-row writes): for `INSERT ... RETURNING`, destructure the array with `const [row] = f(db, {...})`. Safe on a `SELECT` filtering by a unique key. |
| `-- @many` | Returns `Row[]` (the default for `SELECT` and `RETURNING` statements). |
| `-- @exec` | Returns `{ changes, lastInsertRowid }` on SQLite or `{ changes }` on Postgres (the default for write statements without `RETURNING`). |
| `-- @write` | Marks the emitted `Query.writes` flag `true` for routing adapters (DML statements, DML CTEs, and Postgres `FOR [NO KEY] UPDATE` / `FOR [KEY] SHARE` row-locking `SELECT`s set `writes: true` automatically). |
| `-- @param name: T` | Sets the TypeScript type of a parameter that can't be inferred from a column. |
| `-- @col name: T` | Sets the TypeScript type of an output column that the database can't infer, or narrows away `null` (which the generated code then verifies at runtime on every row). |
| `-- @import { A } from './x.ts'` | Imports a TypeScript type used by annotations in this file. |

```sql
-- @import { Isbn } from './ids.ts'

-- @name bookByIsbn
-- @one
-- @param isbn: Isbn
SELECT isbn, title FROM books WHERE isbn = :isbn

-- @name shelfValues
-- @col shelf_value: number
-- @param minValue: number
SELECT isbn, price_cents * stock AS shelf_value
FROM books
WHERE price_cents * stock >= :minValue

-- @name deleteBook
-- @exec
DELETE FROM books WHERE isbn = :isbn
```

See [result annotations](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/one-and-many/main.ts) and [@param, @col and column annotations](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/annotations/main.ts).

Column-level `-- @type` annotations go in `schema.sql`, not in query files; see [types and options](types-and-options.md).

## Parameters

Use named parameters (`:name`); positional `?` placeholders are rejected. Callers pass all parameters in a single object. Postgres infers every parameter type directly. On SQLite, a parameter inherits the type of the column it's compared against (`col = :p`), plus these common forms:

- `LIMIT :n` and `OFFSET :n` → `number`
- `col [NOT] BETWEEN :a AND :b` → type of `col`
- `col LIKE '%' || :p || '%'` (string literals and one parameter concatenated with `||`) → `string`
- `CAST(:p AS T)` → TypeScript type of `T`
- `count(*) > :n` or `:n <= count(col)` → `number`
- Row-value comparisons `(a, b) > (:c, :d)` → type of the matching column position

Any other expression (`OFFSET (:page - 1) * :size`, `x * 2 = :p`, `BETWEEN :a + 1 AND 9`) or a parameter compared against two columns of different types requires `-- @param`. See [parameters](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/parameters/main.ts).

In `INSERT ... SELECT`, a bare parameter in the `SELECT` list takes the type of the target column at that position (`SELECT :postId, ...`). On SQLite, selecting `value` from `json_each(:tagIds)` types `tagIds` as an array of that target column's type, bound as JSON text: `INSERT INTO post_tags (post_id, tag_id) SELECT :postId, value FROM json_each(:tagIds)` ([insert-select](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/insert-select/main.ts)). Because the `SELECT` of an `INSERT` doesn't return rows, duplicate column names like `SELECT p.id, t.id` don't need aliases.

`(:p IS NULL OR col = :p)` is typed on SQLite only. On Postgres, `hyper-sql pull` rejects it (`could not determine data type of parameter $1`) and suggests writing an optional block (`/*if :p*/ AND col = :p /*end*/`) or casting the parameter (`:p::type`).

For list membership, use `col = ANY(:list)` on Postgres ([any-list](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/any-list/main.ts)) or `col IN (SELECT value FROM json_each(:list))` on SQLite ([in-list](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/in-list/main.ts))—one statement handles any list length. Postgres array parameters (`tags && :tags`, `unnest(:ids::int8[])`) need no annotation ([array-params](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/array-params/main.ts)).

For multi-row inserts: use multiple `VALUES` tuples for a fixed count (`VALUES (:aName, :aQty), (:bName, :bQty)`), or select from an array parameter for any length—`INSERT INTO items (name) SELECT value FROM json_each(:names)` on SQLite, or `SELECT unnest(:names::text[])` on Postgres (and parallel arrays `SELECT * FROM unnest(:names::text[], :qtys::int4[])` for multiple columns). Adding `RETURNING` returns a typed row for each inserted item ([insert-many SQLite](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/insert-many/main.ts), [insert-many Postgres](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/insert-many/main.ts)).

## MERGE (Postgres)

Postgres 15+ `MERGE INTO target USING source ON cond` statements with `WHEN [NOT] MATCHED [BY SOURCE | BY TARGET] [AND cond] THEN UPDATE SET .. | INSERT .. VALUES .. | DELETE | DO NOTHING` clauses are typed (SQLite has no `MERGE`). The source may be a table or a `(subquery)`. A bare parameter in `SET` or `INSERT` inherits its target column's type and DDL annotations; other parameters use the lock's types. Without `RETURNING`, the call returns `{ changes }`. With `RETURNING` (Postgres 17+), it returns typed rows: target columns keep their table nullability, source columns become nullable when a `WHEN NOT MATCHED BY SOURCE` clause is present, and `merge_action()` is `'INSERT' | 'UPDATE' | 'DELETE'`. Optional SQL blocks (`/*if*/`, `/*on*/`, `/*sort*/`) aren't allowed inside `MERGE`—write the full statement or one named `MERGE` per variant. As with other write statements, `-- @one` isn't allowed. Example: [merge](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/merge/main.ts).

## Dynamic parts

Conditional blocks are written as SQL block comments, so the file remains valid plain SQL when every block is active. Blocks can't be nested. `hyper-sql pull` prepares every valid variant so the database checks all of them.

| Syntax | Behavior |
|---|---|
| `/*if :p*/ AND ... /*end*/` | Optional `AND` condition in `WHERE` or `HAVING`, included when `p` isn't `undefined` (`p?` can't be `null`). Start with `WHERE 1 = 1` when there's no fixed condition before it. |
| `/*on :f*/ ... /*end*/`, `/*off :f*/ ... /*end*/` | Arbitrary SQL toggled by a boolean flag `f?: boolean` (`on` when true, `off` when not true). Flags that add output columns generate typed overloads for each combination. Up to 3 flags per statement. |
| `/*sort :p a = x \| b = y*/ x /*end*/` | Type-safe `ORDER BY` from a fixed set of choices. `p` becomes a union of the choice names, and the SQL inside the block must match the first choice. |
| `SET /*if :p*/ c = :p, /*end*/ updated = now()` | Optional `UPDATE ... SET` assignment, included when `p` isn't `undefined` (passing `null` sets the column to `NULL`). Keep at least one always-on assignment outside optional blocks. |
| `(a /*if :c*/, c /*end*/) VALUES (:a /*if :c*/, :c /*end*/)` | Optional single-row `INSERT` column and matching value. When omitted, the column falls back to its default, so it must be nullable or have a `DEFAULT`. |

Examples: [if filters](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/if-filters/main.ts), [flags](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/flags/main.ts), [sort choices](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/sort-choices/main.ts), [optional SET](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/optional-set/main.ts), [optional columns](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/optional-columns/main.ts), and all three combined in [a search page](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/search-page/main.ts). Postgres equivalents are in [examples/postgres](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/search-page/main.ts).

## What hyper-sql infers

**Nested rows from JSON.** `json_agg(json_build_object('k', v, ...))` on Postgres and `json_group_array(json_object('k', v, ...))` on SQLite are typed automatically and validated at runtime with no annotation ([SQLite](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/nested-rows/main.ts), [Postgres](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/nested-rows/main.ts)). Column and literal values inherit their schema type and nullability (including outer joins); arbitrary expressions map to `unknown`. Inside JSON, `int8` maps to `number` (throwing outside ±2⁵³), timestamps map to `string`, SQLite `INTEGER` with `-- @type boolean` maps to `0 | 1`, and `numeric` maps to `unknown` (since JSON numbers are IEEE 754 doubles that silently round large decimals). To type an `unknown` JSON value, cast it in SQL—`price::text` (`string`), `price::float8` (`number`), or `CAST(price AS TEXT)` (using Postgres `pg_type` names like `text`, `int4`, `float8` on Postgres)—or select it as its own column. On SQLite, columns and casts inside JSON follow declared types: integer types map to safe `number`, `REAL`/`FLOAT`/`DOUBLE` to `number`, `TEXT` to `string`, and `NUMERIC`/`DECIMAL`/`DATE`/`BLOB`/`ANY` to `unknown`.

`json_agg` over zero rows is `NULL` (`T[] | null`) unless the query has a `GROUP BY` (without `ROLLUP`, `CUBE`, `GROUPING SETS`, or `()`) and no `FILTER`; wrapping it in `coalesce(json_agg(...), '[]')` yields `T[]`. The same JSON list or object inside a correlated scalar subquery—`(SELECT json_group_array(json_object(...)) FROM posts p WHERE p.user_id = u.id)`, optionally wrapped in `coalesce(..., '[]')`—is typed in the subquery's scope with outer columns visible: it's non-null only when aggregating with no `GROUP BY`, `HAVING`, `LIMIT`, `OFFSET`, or `FETCH` (`json_group_array` is `T[]`, `json_agg` is `T[] | null`). Other subqueries (a plain object or a list with `GROUP BY`/`LIMIT`) may return no row and type as `T | null`. Subqueries with set operations, `WITH`, `NATURAL JOIN`, or `USING`, or JSON calls with non-literal keys or `DISTINCT`, fall back to `unknown | null` on Postgres and require `-- @col` on SQLite.

**Joins, nullability, and expressions.** Standard SQL nullability rules are inferred automatically so annotations stay rare: [LEFT JOIN](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/left-join/main.ts), [FULL JOIN](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/full-join/main.ts), [CTE behind an outer join](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/cte-outer-join/main.ts), [coalesce](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/coalesce/main.ts), [aggregates on an empty table](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/empty-aggregate/main.ts), [scalar subquery](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/scalar-subquery/main.ts), [INSERT ... RETURNING](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/insert-returning/main.ts), [DML in a CTE](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/dml-in-cte/main.ts), [ROLLUP](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/rollup/main.ts), [views](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/views/main.ts), [LATERAL, unnest, and VALUES](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/table-functions/main.ts), and [json_each](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/json-each/main.ts). When no rule applies, hyper-sql reports an error naming the annotation or rewrite needed; see [problems](problems.md).

## Dynamic SQL at runtime

Queries whose table name, column list, or full SQL string is decided at runtime can't be statically typed. Use `unchecked<Row>(db, text, params, decode)` for those—your decoder still validates every row at runtime. If you're choosing from a small, fixed list of tables, write one named statement per table instead. See [unchecked on SQLite](https://github.com/RunicCore/hyper-sql/blob/master/examples/host/unchecked-sqlite/main.ts) and [unchecked on Postgres](https://github.com/RunicCore/hyper-sql/blob/master/examples/host/unchecked-postgres/main.ts).

## Calling generated functions

SQLite queries run synchronously via `sqlite(new DatabaseSync(path))` ([Node with node:sqlite](https://github.com/RunicCore/hyper-sql/blob/master/examples/host/node-sqlite/main.ts)). `SqlDb` implements `Disposable` (`using db = sqlite(raw)`), finalizing and clearing its bounded 512-entry LRU prepared statement cache per read mode without closing the caller-owned database.

Postgres queries return promises via `postgres(client)` wrapping a single connection ([Node with pg](https://github.com/RunicCore/hyper-sql/blob/master/examples/host/node-pg/main.ts)). `createPgSqlDb` from `hyper-pg/sql` is also structurally compatible with `PgDb`. Wrap Postgres transactions in `db.transaction(async (tx) => ...)` ([transaction](https://github.com/RunicCore/hyper-sql/blob/master/examples/host/transaction/main.ts)) or open an explicit `AsyncDisposable` transaction handle (`PgTx`) with `await using tx = await db.beginTransaction(options?)` (`tx.commit()` / `tx.rollback()`, auto-rolling back on scope exit if uncommitted).

Always pass a parameter object—even `{}` for queries with no parameters: `f(db, {})`. Both generated query functions and `unchecked<Row>(db, text, params, decode, options?)` accept an optional third (or fifth) `options?: QueryOptions` argument (`{ signal?: AbortSignal }`) to forward cancellation signals to the database handle.

Runtime failures throw typed error classes exported from `@exprtlabs/hyper-sql`: `SqlDecodeError` (cell type mismatch, unsafe integer without `-- @type bigint`, multiple rows on `-- @one`, or `unchecked` decode failure), `SqlParamError` (invalid bound parameter before execution), and `SqlTransactionError` (misused or aborted Postgres transaction).

## A Node app

Node 24+ runs `.ts` files directly by stripping types, so you can launch your app with `node --import @exprtlabs/hyper-sql/register main.ts` (and type-check with `tsc --runExternalCode`). Include `"types": ["node"]` in `tsconfig.json` and install `@types/node` as a dev dependency, or `node:fs` and `node:sqlite` will trigger `TS2591` (the repository examples use `"types": []` because their `main.ts` files don't import Node modules).

```ts
import { readFileSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { sqlite } from '@exprtlabs/hyper-sql'
import { addNote } from './src/add-note.sql'

const raw = new DatabaseSync('app.db')
raw.exec(readFileSync(new URL('./db/schema.sql', import.meta.url), 'utf8')) // creates tables on startup
const db = sqlite(raw)
const [note] = addNote(db, { body: 'first' }) // INSERT ... RETURNING returns rows
```

- `hyper-sql pull` accepts `CREATE TABLE IF NOT EXISTS` in `schema.sql`, so you can run the same schema file on app startup.
- Give timestamp columns a `DEFAULT` in `schema.sql` (`created_at TEXT NOT NULL DEFAULT (datetime('now'))` on SQLite, `created_at timestamptz NOT NULL DEFAULT now()` on Postgres) and omit them from `INSERT`, then read them back with `RETURNING created_at`.
