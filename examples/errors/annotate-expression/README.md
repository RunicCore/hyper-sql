# Annotate expression

Error: src/query.sql: HSQL6004: column doubled: the database cannot solve the type of an expression; add -- @col doubled: <type>

SQLite doesn't report declared types for computed expressions like `price_cents * 2`.

Fix: Add `-- @col doubled: number` above the query.
