# Pull not strict

Error: HSQL8003: books: not STRICT; add STRICT, or set "sqliteStrict": false

`books` in `schema.sql` isn't declared `STRICT`, so SQLite won't enforce its column types on writes. By default, `hyper-sql pull` refuses non-`STRICT` tables so TypeScript types stay trustworthy.

Fix: Add `STRICT` after the closing parenthesis of `CREATE TABLE books (...)`, or set `"sqliteStrict": false` in your options.
