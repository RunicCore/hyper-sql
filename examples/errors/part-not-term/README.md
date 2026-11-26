# Part not term

Error: src/query.sql: HSQL7009: /*if :n*/ must be one whole AND term: start the part with AND

A `WHERE` `/*if*/` block must be a self-contained `AND` condition, but `+ :n` mutates the expression right before it.

Fix: Wrap a complete `AND` condition instead: `/*if :n*/ AND price_cents > :n /*end*/`.
