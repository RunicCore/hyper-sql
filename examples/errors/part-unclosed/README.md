# Part unclosed

Error: src/query.sql: HSQL7004: /*if :max*/ has no /*end*/: add /*end*/ after the last token of the part

The optional block started by `/*if :max*/` is missing its closing `/*end*/`.

Fix: Close the block right after its condition: `/*if :max*/ AND price_cents <= :max /*end*/`.
