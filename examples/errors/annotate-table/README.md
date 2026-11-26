# Annotate table

Error: src/query.sql: HSQL6002: column name: table sqlite_master is not in the lock; add -- @col name: <type>

`sqlite_master` isn't defined in `schema.sql`, so `sql.lock` has no column types for it.

Fix: Add `-- @col name: string` above the query.
