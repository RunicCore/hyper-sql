# Annotate arms

Error: src/query.sql: HSQL6010: column title: its UNION, INTERSECT or EXCEPT arms have different types; add -- @col title: <type>

The two `UNION` branches return different types—`string` (`title`) and `number` (`price_cents`)—and SQLite doesn't determine a single column type for the union.

Fix: Add `-- @col title: string | number` above the query, or ensure both branches return the same type.
