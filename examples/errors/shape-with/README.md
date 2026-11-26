# Shape with

Error: src/query.sql: HSQL4003: WITH list: write name [(columns)] AS (statement), one for each CTE

SQLite allows a single-quoted string (`'x'`) as a CTE name, but hyper-sql expects standard SQL identifiers in `WITH name [(columns)] AS (...)`.

Fix: Use an unquoted or double-quoted identifier: `WITH x AS (SELECT isbn FROM books) SELECT isbn FROM x`.
