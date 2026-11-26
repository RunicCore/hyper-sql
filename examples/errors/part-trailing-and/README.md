# Part trailing and

Error: src/query.sql: HSQL7008: /*if :p*/ ends with AND: move the AND to the front, /*if :p*/ AND … /*end*/

The optional block puts `AND` at the end instead of the front, which breaks syntax when it's the last condition.

Fix: Put `AND` at the start of the block: `WHERE price_cents > 0 /*if :p*/ AND title = :p /*end*/`.
