# Annotate shape

Error: src/query.sql: HSQL6007: parameter t: it is not compared with a column of the query, so its type is not known; add -- @param t: <type>

On SQLite, hyper-sql infers parameter types from the column they're compared against, but `:t` is compared against the expression `lower(title)` rather than a bare column.

Fix: Add `-- @param t: string` above the query.
