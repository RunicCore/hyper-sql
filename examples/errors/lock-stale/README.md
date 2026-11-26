# Lock stale

Error: src/query.sql:1:1: HSQL1003: changed since the last sql pull: run hyper-sql pull

`src/query.sql` was edited after `sql.lock` was generated (`sql.lock` still reflects `SELECT isbn, title FROM books`), so the lock is out of sync with your SQL.

Fix: Run `hyper-sql pull` and commit the updated `sql.lock`.
