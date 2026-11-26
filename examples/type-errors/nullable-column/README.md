# Nullable column

Error: TS18047: 'book.meta' is possibly 'null'.

The SQL query itself is valid, but `books.meta` is a nullable `TEXT` column, so `meta` has type `string | null`. Calling a string method on it directly in `main.ts` triggers a TypeScript error.

Fix: Handle `null` in `main.ts` (for example `book?.meta?.toUpperCase()`), or mark the column `NOT NULL` in `schema.sql` if it can never be null and re-run `hyper-sql pull`.
