---
name: hyper-sql
description: Use when a TypeScript project imports a .sql file as a module, when tsc reports a Problem<"..."> type error or "changed since the last sql pull", when a project uses or needs sql.lock or a contentMappers entry for .sql, or when code calls @exprtlabs/hyper-sql (sqlite, postgres, unchecked, hyper-sql pull).
---

# hyper-sql

Write plain `.sql` files and let TypeScript 7.1's content mapper turn each one into a typed module at build time—so `tsc`, your editor, and native builds check every query and every call site. A database inspects your queries once via `hyper-sql pull` and saves the results to a committed `sql.lock` file; no database is needed at build time. Supports SQLite and Postgres.

## The loop

1. Put your schema DDL in `db/schema.sql` (the schema after all migrations), or point the `schema` option at its path. SQLite tables must be `STRICT` by default.
2. Put one statement in `src/<name>.sql` (the filename becomes the exported function name), or put multiple statements in one file using `-- @name x` headers.
3. Run `hyper-sql pull` and commit `sql.lock`. Re-run `hyper-sql pull` whenever you change a query's SQL or edit `schema.sql`.
4. Import the `.sql` file directly—`import { userByEmail } from './src/user-by-email.sql'`—and call it with a database handle and a parameter object (see [a Node entry file](references/files.md)).
5. Type-check with `tsc --runExternalCode`. Any query issue shows up as a `Problem<"...">` type error at the exact SQL position, with the fix included in the message.

Configure hyper-sql inside `contentMappers` in `tsconfig.json`: see [a SQLite project](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/one-statement/tsconfig.json) and [a Postgres project](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/one-and-many/tsconfig.json). Make sure `include` covers your `.sql` files. To run on Node without a build step, use `node --import @exprtlabs/hyper-sql/register app.ts`; for tools that don't support content mappers, run `hyper-sql emit` (or `hyper-sql emit --extensionless` for extensionless schema imports) to generate `q.sql.gen.ts` files.

## Rules that prevent build failures

- Never edit a generated module. Fix the `.sql` file, an annotation, or your `tsconfig.json` options instead.
- Every `Problem` tells you how to fix it. Apply the fix at the line it points to—don't silence it with a cast or `any`.
- When a query can't be typed automatically, use hyper-sql's explicit local constructs: `-- @col` / `-- @param` annotations, `/*on*/` flags, `/*sort*/` choices, one named statement per table, or `unchecked<Row>(db, text, params, decode)` for dynamic runtime SQL. Never assemble SQL strings manually.
- Template tags like `` sql`...` `` inside `.ts` files aren't checked. Put queries in `.sql` files.
- A stale lock isn't a type bug—just run `hyper-sql pull`.

## Quick reference

- **Query annotations** (`-- @tag` in `.sql` files; unused/redundant tags are errors):
  - `-- @name fn` splits multiple statements in one file into named exports (`@import` may stand at the top; statement tags go directly below their `-- @name`).
  - `-- @one` returns `Row | undefined` (throws on 2+ rows; `SELECT` only, never on writes), `-- @many` returns `Row[]` (default for `SELECT`/`RETURNING`), `-- @exec` returns `{ changes, lastInsertRowid }` (SQLite) or `{ changes }` (Postgres).
  - `-- @write` marks a statement as `Query.writes = true` (e.g., a `SELECT` calling a volatile function), alongside automatic AST detection of DML, DML CTEs, and Postgres `FOR UPDATE`/`FOR SHARE` row-locking `SELECT`s.
  - `-- @param p: T`, `-- @col c: T`, and `-- @import { T } from './x.ts'` type expressions or narrow `null` (verified at runtime).
- **Schema annotations** (`schema.sql`): put `-- @type T [check fn] [from './x.ts']` on the column's starting line for branded types, literal unions, SQLite `boolean`/`bigint`, Postgres `int8`→`number` or `timestamptz`→`Date`, or JSON with a runtime type guard.
- **Dynamic SQL blocks** (valid SQL comments, non-nested, all variants verified by `pull`):
  - `/*if :p*/ AND ... /*end*/` optional `WHERE`/`HAVING` filter, optional `UPDATE SET` item, or optional `INSERT` column/value.
  - `/*on :f*/ ... /*end*/` and `/*off :f*/ ... /*end*/` boolean flag blocks (up to 3 flags per statement; generates typed overloads when columns change).
  - `/*sort :p a = x | b = y*/ x /*end*/` type-safe `ORDER BY` (body must match the first choice).
- **Nested JSON rows**: `json_group_array(json_object(...))` (SQLite) and `json_agg(json_build_object(...))` (Postgres) infer and validate nested object arrays automatically—use `coalesce(json_agg(...), '[]')` on Postgres for a non-null array.
- **Multi-row inserts & Postgres `MERGE`**: insert dynamic lists via `INSERT ... SELECT value FROM json_each(:xs)` (SQLite) or `SELECT unnest(:xs::text[])` (Postgres), with optional `RETURNING`. Postgres 15+ `MERGE` (17+ with `RETURNING` and `merge_action()`) is fully typed without dynamic blocks.
- **Options & runtime**: set `columnCase: 'preserve' | 'camel'` in `tsconfig.json` to map `snake_case` columns to `camelCase` row properties. Generated query functions and `unchecked()` accept an optional 3rd `options?: QueryOptions` (`{ signal?: AbortSignal }`); `SqlDb` implements `Disposable` (`using db = sqlite(raw)` with a bounded 512-entry LRU statement cache per read mode); Postgres supports `await using tx = await db.beginTransaction()` (`PgTx` `AsyncDisposable`) and `hyper-pg/sql` (`createPgSqlDb`).

See [references/files.md](references/files.md) and [references/types-and-options.md](references/types-and-options.md) for full rules and runnable examples.

## Reference guides

| Topic | File |
|---|---|
| Full runtime API, adapters, `unchecked`, CLI flags, and `tsconfig.json` options | [API.md](../../API.md) |
| Writing query files: names, result annotations, `@param`, `@col`, conditional filters, flags, sorts, list parameters, optional `SET`/`INSERT` columns, `unchecked` | [references/files.md](references/files.md) |
| Running `hyper-sql pull`, committing `sql.lock`, `STRICT` tables, and CI checks with `pull --check` | [references/pull-and-lock.md](references/pull-and-lock.md) |
| Column TypeScript types, `@type` annotations, and project options (`int8`, `timestamp`, `columnCase`, arrays, SQLite integers) | [references/types-and-options.md](references/types-and-options.md) |
| Every build and pull error code (`HSQL1001`–`HSQL9008`), its cause, and its fix | [references/problems.md](references/problems.md) |

Before using a feature, check its linked example in the GitHub repository or the online playground—each link opens a small, runnable project that builds and passes end to end.
