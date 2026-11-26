# Annotation column type

Error: schema.sql: HSQL3012: column flights.gate: the database type point has no TypeScript type here; add -- @type <type> on the column

`flights.gate` has Postgres type `point`, which has no built-in TypeScript mapping in hyper-sql.

Fix: Add a `-- @type` annotation on the column in `schema.sql`, such as `gate point -- @type Gate from ./types.ts`.
