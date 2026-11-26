# Part stray end

Error: src/query.sql: HSQL7003: /*end*/ closes no part: remove it, or open the part with /*if :p*/

There's an `/*end*/` comment with no matching opening `/*if*/`, `/*on*/`, `/*off*/`, or `/*sort*/` block.

Fix: Remove the stray `/*end*/`, or add the opening directive before it.
