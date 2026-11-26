# Part first term

Error: src/query.sql: HSQL7007: /*if :p*/ must follow another term: write WHERE 1 = 1 /*if :p*/ AND … /*end*/ (HAVING 1 = 1 for HAVING), and keep the WHERE word outside the part

The `/*if :p*/` block wraps the `WHERE` keyword itself, which would leave invalid SQL or break subsequent filters when omitted.

Fix: Keep `WHERE` outside the block with an always-true anchor: `WHERE 1 = 1 /*if :p*/ AND title = :p /*end*/`.
