# Typing natural

Error: src/query.sql: HSQL5001: NATURAL JOIN: use ON with qualified columns

`NATURAL JOIN` implicitly joins on any shared column names, making the join columns invisible in the SQL and fragile whenever a table gains a column.

Fix: Write an explicit `ON` clause with qualified columns: `JOIN authors a ON a.id = b.author_id`.
