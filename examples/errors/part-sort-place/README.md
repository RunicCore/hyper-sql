# Part sort place

Error: src/query.sql: HSQL7026: /*sort :s …*/ stands outside an ORDER BY: write ORDER BY /*sort :p a = x | b = y*/ x /*end*/

This `/*sort*/` directive is placed inside a `WHERE` clause, but `/*sort*/` is only valid inside `ORDER BY`.

Fix: Move it into `ORDER BY`: `ORDER BY /*sort :s a = title | b = isbn*/ title /*end*/`.
