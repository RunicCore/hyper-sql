# Part nested

Error: src/query.sql: HSQL7002: a mark inside a part: marks do not nest, so close the part with /*end*/ first

An optional SQL block opens inside another optional block, but hyper-sql doesn't allow nested blocks.

Fix: Close the first block before opening the next: `/*if :a*/ AND title = :a /*end*/ /*if :b*/ AND price_cents <= :b /*end*/`.
