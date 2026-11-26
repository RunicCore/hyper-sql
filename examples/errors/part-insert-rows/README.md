# Part insert rows

Error: src/query.sql: HSQL7020: /*if :n*/ is in a VALUES list of more than one row: an optional column needs a single-row VALUES, so write one statement for each row / src/query.sql: HSQL7020: /*if :n*/ is in a VALUES list of more than one row: an optional column needs a single-row VALUES, so write one statement for each row / src/query.sql: HSQL7019: /*if :n*/ needs the part with the same name at the same place in the other list: (a /*if :c*/, c /*end*/) VALUES (:a /*if :c*/, :c /*end*/)

Optional `INSERT` columns only work with single-row `VALUES` because each column block must pair with exactly one value block; multi-row `VALUES` creates multiple value blocks for one column.

Fix: Split the insert into single-row statements, or omit the optional column block.
