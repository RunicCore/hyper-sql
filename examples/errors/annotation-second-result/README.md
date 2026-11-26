# Annotation second result

Error: src/query.sql: HSQL3003: second result annotation

A statement can only have one result-shape annotation (`@one`, `@many`, or `@exec`), but this query specifies two.

Fix: Remove the extra annotation and keep only the one you want (`-- @one` or `-- @many`).
