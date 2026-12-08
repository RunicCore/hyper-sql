# @exprtlabs/hyper-sql

A SQL-first, type-safe database layer for TypeScript. Write plain `.sql` files and let TypeScript 7.1's content mapper turn each one into a typed module at build time, so `tsc`, your editor, and the HyperTS compiler check every query and every call site. A database inspects your queries once (`hyper-sql pull`) and saves the results to a committed `sql.lock` file—no database connection is needed at build time. Supports SQLite and Postgres.

> **Docs & Playground:** Explore the [documentation and interactive playground](https://runiccore.github.io/hyper-sql/) or browse the source on [GitHub](https://github.com/RunicCore/hyper-sql).

## Why hyper-sql?

- **Real SQL, zero DSL tax:** Write CTEs, `RETURNING`, `MERGE`, `ROLLUP`, views, and nested `json_agg` / `json_group_array` queries in plain `.sql` files and import them like `.ts` modules.
- **Database-verified types & offline CI:** `hyper-sql pull` asks SQLite or Postgres to describe every query once and writes `sql.lock`. Builds never need a running database, and `hyper-sql pull --check` catches stale locks in CI.
- **Fast `tsc` & fast runtime:** Emits flat `Params` and `Row` interfaces (no heavy query-builder type gymnastics), skips runtime query-builder AST construction, keeps a bounded 512-entry LRU SQLite prepared statement cache per read mode with selective unboxed-integer reads (`readBigInts: false`), supports binary Postgres clients (`postgres(client, { binary: true })`), optional `options?: QueryOptions` (`AbortSignal`) on generated query functions and `unchecked()`, `Disposable` / `AsyncDisposable` handles (`using db = sqlite(raw)`, `await using tx = await db.beginTransaction()`), `-- @write` (`Query.writes` routing metadata), `columnCase: 'preserve' | 'camel'`, and zero-object columnar batch decoding (`decodeColumns`).
- **Type-safe dynamic SQL:** Optional `WHERE` filters, boolean flags with typed overloads, safe `ORDER BY` choices, and partial updates live in SQL comments—every variant verified by the database during `pull`.
- **Zero dependencies & driver-agnostic:** Bring your own `node:sqlite`, `pg`, `hyper-pg/sql` (`createPgSqlDb`, structurally compatible with `PgDb`), or compatible client. Works on Node 24+ (via `@exprtlabs/hyper-sql/register` or `hyper-sql emit --extensionless`) and compiles natively under HyperTS strict mode.

## How it works

To TypeScript, a `.sql` file is just plain text—it has no way of knowing what columns a query returns or what types its parameters expect. Your database does. hyper-sql asks the database once and caches the answer:

1. **Pull (`hyper-sql pull`).** Loads your `schema.sql` into a scratch database (an in-memory database on SQLite, or a rolled-back transaction on Postgres), asks the database to prepare each query without executing it, and writes every column's and parameter's type and nullability to `sql.lock`. Commit `sql.lock` with your code. This is the only step that touches a database.
2. **Build (`tsc`).** TypeScript's content mapper compiles each `.sql` file and its lock entry into a typed module. Import a `.sql` file just like a `.ts` module and call it as a regular function. Mistakes in your SQL show up as `Problem<"...">` type errors right at the offending line, with a message explaining how to fix them.
3. **Run.** Each generated function sends its SQL to your database driver and validates every returned row against the types recorded in `sql.lock`.

Whenever you change a query or edit your schema, re-run `hyper-sql pull`. If you forget, the build tells you: `HSQL1003: changed since the last sql pull: run hyper-sql pull`. See [pull and lock](skills/hyper-sql/references/pull-and-lock.md) for details.

## Quick start

1. Install the package: `npm install @exprtlabs/hyper-sql`
2. Follow the five-step workflow in [the loop](skills/hyper-sql/SKILL.md#the-loop): write your schema, add a `.sql` file, run `hyper-sql pull`, import the query, and run `tsc`.
3. Browse or copy a complete working project: [SQLite](examples/sqlite/one-statement/) or [Postgres](examples/postgres/one-and-many/). Every folder under [examples/](examples/) demonstrates a single feature, alongside an `expected.txt` showing what `main.ts` outputs.

For the complete runtime, CLI, and options reference, see [API.md](API.md). For query annotations, lock-file rules, type mappings, configuration options, and every error message with its fix, see [skills/hyper-sql/references/](skills/hyper-sql/references/).

## Docs and playground

Run `npm run site` to build the complete static site into `dist/site`: the VitePress documentation (from `docs/`) at the root, and the interactive browser playground under `playground/`. Links default to a `/hyper-sql/` base path; run `DOCS_BASE=/ npm run site` if you're hosting at a domain root. Use `npm run docs:dev` for live-reloading docs development.

Serve `dist/site` with any static file server that handles concurrent requests well (the playground loads roughly 70 modules at startup, which can cause `python3 -m http.server` to drop connections). Inside the playground, pick any example (search the picker or step through with the arrow buttons), edit the files, and hit **Pull** or **Run** to see diagnostics in **Problems** and results in **Output**. The theme follows your system's light or dark preference. Selecting a preset updates the URL hash to `playground/#preset=<group>/<name>` so you can share direct links. Everything runs locally in your browser tab.

## Agent skill

The package ships an agent skill in `skills/hyper-sql/` (`SKILL.md` plus `references/`), along with the `examples/` it links to. Symlink it into your agent's skills directory—for example `~/.claude/skills/hyper-sql` (Claude Code) or `~/.gemini/config/skills/hyper-sql` (Antigravity):

```sh
ln -s "$PWD/node_modules/@exprtlabs/hyper-sql/skills/hyper-sql" ~/.claude/skills/hyper-sql
ln -s "$PWD/node_modules/@exprtlabs/hyper-sql/skills/hyper-sql" ~/.gemini/config/skills/hyper-sql
```

You can also link it into `.claude/skills/` to scope it to a single repository. All links inside the skill are relative, so they resolve the same way through the symlink. See [docs/guide/agent-skill.md](docs/guide/agent-skill.md) for details.
