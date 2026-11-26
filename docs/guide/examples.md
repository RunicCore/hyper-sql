# Examples

The `examples/` directory in the repository contains a small, self-contained project for every hyper-sql feature. Each folder includes:

- `schema.sql` — the database schema
- `src/*.sql` — the query files
- `main.ts` — the TypeScript code calling those queries
- `expected.txt` — the exact output from running `main.ts`

Click any link below to open that project straight in the [playground](./playground), where you can inspect the generated TypeScript, tweak the SQL, and run it live. The SQLite examples model a bookshop; the Postgres examples model flights and bookings.

<!--@include: ../.vitepress/generated/examples.md-->

### Error examples

`examples/errors/` contains a dedicated reproduction project for every error message hyper-sql and `hyper-sql pull` can report. Each folder has a failing query plus a `README.md` explaining the error and how to fix it. Browse the full catalog—with direct playground links—on the [Errors](/reference/errors) reference page.
