# Part malformed

Error: src/query.sql: HSQL7001: malformed mark: write /*if :p*/, /*on :f*/, /*off :f*/, /*sort :p a = x | b = y*/ or /*end*/

The block comment `/*if :max extra*/` looks like a hyper-sql directive, but an `/*if*/` block only takes a single `:param` name.

Fix: Remove the extra token: `/*if :max*/ AND price_cents <= :max /*end*/`.
