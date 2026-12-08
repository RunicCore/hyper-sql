# Pull and lock

## What `hyper-sql pull` does

`hyper-sql pull [-p tsconfig.json]` reads your project options, asks the database to describe every query, and writes the lock file at the configured `lock` path (default `sql.lock`). The lock records the schema hash, every table and view (column types, `NOT NULL` flags, and defaults), every statement's hash, parameter types, and output columns, plus Postgres enum labels.

- **SQLite:** Loads `schema.sql` into an in-memory database and prepares each query. Requires Node 24+ and no database server.
- **Postgres:** Connects to `DATABASE_URL` (`postgres://user:password@host:port/database?sslmode=disable|require|verify-full`), applies `schema.sql` inside a rolled-back transaction, and describes every query over the Postgres wire protocol (SCRAM-SHA-256 + TLS, no external driver required).

If a query fails to prepare, `hyper-sql pull` prints the database's error message and SQL position and exits without updating the lock. Fix the failing query before pulling again.

## The lock file

Commit `sql.lock`. Because the mapper reads only your SQL files, annotations, and `sql.lock`, CI and build machines produce identical types without a database connection. Never edit `sql.lock` manually.

A statement becomes stale when its SQL changes after the last `hyper-sql pull`. The hash ignores `--` annotations, plain comments, and whitespace, so editing an annotation or adding blank lines won't invalidate the lock—changing SQL or a conditional block (`/*if*/`, `/*sort*/`) will. Stale entries surface as `changed since the last sql pull: run hyper-sql pull` on the modified query file (or line 1 of `schema.sql` when the schema changed). Until you pull again, TypeScript still checks the rest of your project using the previous lock so other errors remain visible. See [a stale lock](https://github.com/RunicCore/hyper-sql/blob/master/examples/errors/lock-stale/README.md) and [a missing lock](https://github.com/RunicCore/hyper-sql/blob/master/examples/errors/lock-missing/README.md).

Run `hyper-sql pull --check` in CI to fail with exit code `1` if the lock is out of date, without modifying any files.

## STRICT tables

On SQLite, `hyper-sql pull` rejects any table in `schema.sql` that isn't declared `STRICT`, printing one error per table: `t: not STRICT; add STRICT, or set "sqliteStrict": false`. `STRICT` ensures SQLite enforces declared column types on every write, so TypeScript's static types match real stored values. Add `STRICT` right after the closing parenthesis of `CREATE TABLE`. Views and virtual tables are exempt.

`STRICT` tables still allow `ANY` columns, typed as `number | bigint | string | Uint8Array` (plus `| null` when nullable) unless narrowed with `-- @col` ([any-column](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/any-column/main.ts)).

To allow non-`STRICT` SQLite tables, set `"sqliteStrict": false` in your options. Columns then follow SQLite affinity rules (with declared types containing `DATE`, `TIME`, or `STAMP` mapped to `string`) and rely on runtime validation. See [the refusal](https://github.com/RunicCore/hyper-sql/blob/master/examples/errors/pull-not-strict/README.md). Postgres has no equivalent option.

## Views

Views (`CREATE VIEW`, and Postgres `CREATE MATERIALIZED VIEW`) are recorded in `sql.lock` like tables. Every view column is nullable with no default, because neither database reports `NOT NULL` for view columns. Postgres supplies types for all view columns; SQLite supplies declared types for bare table columns (recording their origin column in the lock so queries over the view resolve properly) and leaves expression columns untyped—add a `-- @type` annotation on that column in `schema.sql` (matching either its select item or the view's column list), or the build reports `column v.c: the column has no declared type; add -- @type <type> on the column`. On SQLite, a `UNION` over view columns also needs `-- @col`. Referencing a missing table in a view causes a schema error during pull. See [SQLite views](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/views/main.ts) and [Postgres views](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/views/main.ts).

## Table functions and other FROM items

On Postgres, columns from `LATERAL` subqueries, table functions (`unnest`, `generate_series`), and `VALUES` lists work at the top level without annotations—they take the database's reported type as nullable, and `-- @col` can narrow out `null` ([table-functions](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/table-functions/main.ts)). On SQLite, `json_each` and `json_tree` have built-in column types (`key`, `value`, and `atom` are nullable `ANY`; `type`, `fullkey`, and `path` are `string`; `id` is `number`; `parent` is `number | null`; see [json-each](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/json-each/main.ts)). Other SQLite table functions, such as `pragma_table_info`, require `-- @col`.

## Other pull errors

`hyper-sql pull` also rejects:

- Transaction statements (`BEGIN`, `COMMIT`, `ROLLBACK`, etc.) inside a Postgres `schema.sql`, because `pull` runs the schema inside its own rolled-back transaction.
- Queries referencing a table that isn't defined in `schema.sql`.
- Parameters that resolve to conflicting database types across different variants of a dynamic query.

See [problems](problems.md) for every error message and fix.
