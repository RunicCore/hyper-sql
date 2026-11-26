# Annotate unresolved

Error: src/query.sql: HSQL6003: column rowid: rowid is no column of one FROM item; add -- @col rowid: <type>

`rowid` is an implicit SQLite column that isn't declared on `books` in `schema.sql`, so hyper-sql can't look up its type from `sql.lock`.

Fix: Add `-- @col rowid: number` above the query, or select an explicit column from the schema.
