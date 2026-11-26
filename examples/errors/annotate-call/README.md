# Annotate call

Error: src/query.sql: HSQL6001: column name: it may come from a table function or a VALUES list, whose columns the mapper does not know; add -- @col name: <type>

`name` comes from `pragma_table_info`, a SQLite table function whose output columns hyper-sql doesn't know ahead of time (unlike tables, views, subqueries, `json_each`, and `json_tree`).

Fix: Add `-- @col name: string` above the query.
