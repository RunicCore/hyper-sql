# Part not whole

Error: src/query.sql: HSQL7012: /*if :p*/ must be one whole term: its brackets must close inside it, and it must not run into the next clause (ORDER BY, GROUP BY, LIMIT, UNION, …)

The optional block extends past the `WHERE` condition into the `ORDER BY` clause, violating the rule that each block must be one self-contained term.

Fix: Close the block before `ORDER BY`: `/*if :p*/ AND price_cents <= :p /*end*/ ORDER BY title`.
