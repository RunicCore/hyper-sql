# Annotation one on dml

Error: src/query.sql: HSQL3015: @one on a statement that changes data: the change is made before a second row shows, so use @many

`-- @one` throws if a query returns a second row, but `INSERT`, `UPDATE`, and `DELETE` have already mutated the database by the time rows come back. Because of that, `-- @one` isn't allowed on write statements, even single-row ones.

Fix: Use `-- @many` (with `const [row] = f(db, ...)` for `RETURNING`), or `-- @exec` if you don't need rows back. Reserve `-- @one` for `SELECT` queries.
