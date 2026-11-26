# Part insert pair

Error: src/query.sql: HSQL7019: /*if :n*/ needs the part with the same name at the same place in the other list: (a /*if :c*/, c /*end*/) VALUES (:a /*if :c*/, :c /*end*/) / src/query.sql: HSQL7019: /*if :m*/ needs the part with the same name at the same place in the other list: (a /*if :c*/, c /*end*/) VALUES (:a /*if :c*/, :c /*end*/)

An optional `INSERT` column and its corresponding value must share the same `/*if :name*/` parameter, but here the column uses `:n` while the value uses `:m`.

Fix: Use the same parameter name in both lists: `/*if :n*/, note /*end*/` and `/*if :n*/, :n /*end*/`.
