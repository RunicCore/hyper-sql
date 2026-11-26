# Error examples

Each folder here reproduces one error message from `src/mapper/problems.ts` or `src/pull/messages.ts` (the folder name matches the message ID). The example runner verifies that each folder fails with the exact lines in its `expected.txt`.

The following message IDs don't have standalone example folders (`node scripts/problems.js --check` requires every ID to have either a folder or a row below):

| Id | Reason |
|---|---|
| `shape-unbalanced` | The database catches an unbalanced parenthesis first, before hyper-sql parses the query. |
| `shape-merge` | Postgres rejects a `MERGE` missing `USING`, `ON`, or a `WHEN` clause before hyper-sql sees it, and SQLite doesn't support `MERGE`. |
| `shape-statement-empty` | SQLite reports "The SQL query contains no statements." before hyper-sql inspects the file. |
| `typing-ambiguous` | The database reports an ambiguous column error (`ambiguous column name` on SQLite, `column reference is ambiguous` on Postgres) first. |
| `annotate-origin` | Rare edge case where the database reports a different origin column than the SQL text implies; add the `-- @col` annotation shown in the message. |
| `part-set-alone` | If every optional assignment in a `SET` clause is omitted, the resulting SQL has an empty `SET`, so `hyper-sql pull` reports the database's syntax error first. |
| `part-insert-first` | If every optional column in an `INSERT` is omitted, the column list is empty, so `hyper-sql pull` reports the database's syntax error first. |
| `pull-no-database-url` | Occurs when running `hyper-sql pull` on a Postgres project without `DATABASE_URL` set in your environment. Set `DATABASE_URL` to your connection string. |
| `pull-no-sqlite` | Occurs on Node versions before Node 24 that don't include `node:sqlite`. Upgrade to Node 24 or later. |
