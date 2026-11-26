# Pull transaction

Error: schema.sql:1:1: HSQL8007: BEGIN controls the transaction that the pull rolls back: take it out of the schema file

`schema.sql` contains a `BEGIN` statement. Because `hyper-sql pull` applies your schema inside its own rolled-back transaction on Postgres, explicit transaction statements inside `schema.sql` interfere with that rollback.

Fix: Remove `BEGIN`, `COMMIT`, and `ROLLBACK` statements from `schema.sql`.
