# Typing star

Error: src/query.sql: HSQL5004: * cannot list the columns of j: write the columns by name

The query uses `j.*` on a table function (`pragma_table_info`) whose columns hyper-sql can't expand automatically (only `json_each` and `json_tree` have built-in column definitions on SQLite).

Fix: List the columns explicitly (e.g. `j.name`) and add a `-- @col` annotation for each one.
