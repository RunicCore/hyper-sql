# Part set item

Error: src/query.sql: HSQL7015: /*if :t*/ must be one whole SET item with its comma: write SET /*if :p*/ c = :p, /*end*/ updated = now()

Each optional block in an `UPDATE ... SET` clause must wrap a single column assignment with its comma, but this block wraps two.

Fix: Give each optional assignment its own block: `SET price_cents = :c /*if :t*/, title = :t /*end*/`.
