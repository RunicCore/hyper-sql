# Part no default

Error: src/query.sql: HSQL7022: /*if :q*/: column quantity is NOT NULL and has no default, so it cannot be left out: write it outside the part, or give the column a DEFAULT in schema.sql and run hyper-sql pull

`quantity` is `NOT NULL` with no `DEFAULT`, so omitting it from an `INSERT` would fail at runtime.

Fix: Move `quantity` outside the optional block, or add a `DEFAULT` in `schema.sql` and re-run `hyper-sql pull`.
