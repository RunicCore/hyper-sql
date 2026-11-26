# Part sort form

Error: src/query.sql: HSQL7023: /*sort :s …*/ must list its choices as name = SQL, split by |: /*sort :p newest = t.created_at DESC | title = t.title, t.id*/ t.created_at DESC /*end*/ (a lone | of the SQL goes in brackets)

A `/*sort*/` directive must define `name = SQL` pairs separated by `|`, but this one only writes `newest` with no `= SQL` expression.

Fix: Provide valid choices inside `ORDER BY`: `/*sort :s newest = title DESC | oldest = title*/ title DESC /*end*/`.
