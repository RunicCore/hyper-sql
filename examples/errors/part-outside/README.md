# Part outside

Error: src/query.sql: HSQL7013: parameter :max is used in /*if :min*/ and outside it: use it in one place

`:max` is referenced both inside an optional block and outside it, which breaks when the block is omitted.

Fix: Use `:max` in only one place, or introduce a second parameter name for the other use.
