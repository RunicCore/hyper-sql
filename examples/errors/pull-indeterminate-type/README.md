# Pull indeterminate type

Error: src/query.sql:1:33: HSQL8010: could not determine data type of parameter $1 / Postgres cannot settle the type of a parameter here: write the filter as a part, /*if :p*/ AND col = :p /*end*/, or cast the parameter, :p::type

Postgres infers a parameter's type from its first occurrence. In `:id IS NULL OR id = :id`, `:id IS NULL` gives Postgres no type information, so `hyper-sql pull` fails and suggests two fixes (SQLite handles this form automatically).

Fix: Use an optional block (`/*if :id*/ AND id = :id /*end*/`) so the filter is omitted when `id` is `undefined`, or cast the parameter explicitly (`(:id::int IS NULL OR id = :id)`).
