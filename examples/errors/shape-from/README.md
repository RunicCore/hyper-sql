# Shape from

Error: src/query.sql: HSQL4004: FROM item: write a table, a function call or a (subquery), then its alias

SQLite allows a single-quoted string (`'books'`) as a table name, but hyper-sql requires a table identifier, table function, or `(subquery)` in `FROM`.

Fix: Remove the single quotes (or use double quotes): `SELECT isbn FROM books`.
