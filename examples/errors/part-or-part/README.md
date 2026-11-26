# Part or part

Error: src/query.sql: HSQL7010: /*if :p*/ would change how the other terms bind with OR: put the OR terms in brackets, /*if :p*/ AND (a OR b) /*end*/

Starting an optional block with `OR` would alter operator precedence across the rest of the `WHERE` clause.

Fix: Write it as an `AND` block with any `OR` logic parenthesized inside: `/*if :p*/ AND (a OR b) /*end*/`.
