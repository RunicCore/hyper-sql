# Pull query error

Error: src/query.sql:1:1: HSQL8004: no such column: titel

SQLite failed to prepare the query because `books` has no column named `titel`. `hyper-sql pull` stops without modifying `sql.lock`.

Fix: Fix the column name (`SELECT title FROM books`) and re-run `hyper-sql pull`.
