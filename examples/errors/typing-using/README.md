# Typing using

Error: src/query.sql: HSQL5002: JOIN .. USING: use ON with qualified columns

`JOIN ... USING` merges columns from both tables into a single unqualified column, which hyper-sql doesn't support.

Fix: Use an explicit `ON` clause with qualified columns: `JOIN books b ON b.isbn = o.isbn`.
