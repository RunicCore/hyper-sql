# Part or before

Error: src/query.sql: HSQL7011: /*if :p*/ follows an OR in the same clause, so its AND would bind to the last term only: put the OR terms in brackets before it, WHERE (a OR b) /*if :p*/ AND … /*end*/

Because `AND` binds tighter than `OR`, putting an optional `AND` block directly after an unparenthesized `OR` would only apply to `title = 'b'`.

Fix: Parenthesize the `OR` expression before the block: `WHERE (title = 'a' OR title = 'b') /*if :p*/ AND price_cents <= :p /*end*/`.
