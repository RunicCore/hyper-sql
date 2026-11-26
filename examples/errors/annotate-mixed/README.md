# Annotate mixed

Error: src/query.sql: HSQL6009: column what: its arguments have different types, and the database cannot solve the type of a call; add -- @col what: <type>

`coalesce` is called with both a `string` (`note`) and a `number` (`quantity`), and SQLite doesn't report a result type for the call.

Fix: Add `-- @col what: string | number` above the query.
