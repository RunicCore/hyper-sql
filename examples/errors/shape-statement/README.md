# Shape statement

Error: src/query.sql: HSQL4002: a statement is a SELECT, INSERT, UPDATE, DELETE or MERGE (Postgres), after any WITH list, not PRAGMA: run it on the raw database handle

Query files only support `SELECT`, `INSERT`, `UPDATE`, `DELETE`, and Postgres `MERGE` statements (optionally prefixed with `WITH`), so `PRAGMA` isn't allowed here.

Fix: Run `PRAGMA` statements directly on your raw database driver in TypeScript instead.
