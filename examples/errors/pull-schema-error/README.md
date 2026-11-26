# Pull schema error

Error: HSQL8002: schema.sql: near "TABL": syntax error

SQLite rejected `schema.sql` with a syntax error (`CREATE TABL` instead of `CREATE TABLE`), so `hyper-sql pull` aborted without updating `sql.lock`.

Fix: Fix the DDL syntax in `schema.sql` and run `hyper-sql pull` again.
