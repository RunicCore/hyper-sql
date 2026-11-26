# Part elsewhere

Error: src/query.sql: HSQL7006: /*if :n*/ stands where no part may: it is one AND term of a WHERE or HAVING clause, one item of a SET list, or one INSERT column with its value; for other text use a flag, /*on :f*/ … /*end*/

`/*if :p*/` can only wrap a `WHERE`/`HAVING` `AND` condition, a `SET` assignment, or an `INSERT` column/value pair—not clauses like `LIMIT`.

Fix: Use a boolean flag instead: `/*on :limited*/ LIMIT 10 /*end*/`.
