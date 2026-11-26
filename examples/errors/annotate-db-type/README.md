# Annotate db type

Error: src/query.sql: HSQL6006: column spot: the database type point has no TypeScript type here; add -- @col spot: <type>

Postgres reports `spot` as type `point`, which has no built-in TypeScript mapping in hyper-sql.

Fix: Cast it to a supported type (`SELECT point(1, 2)::text AS spot`), or add `-- @col spot: string` above the query.
