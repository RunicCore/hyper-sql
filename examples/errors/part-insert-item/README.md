# Part insert item

Error: src/query.sql: HSQL7017: /*if :n*/ must be one item of the list with its comma in front: (a /*if :c*/, c /*end*/) VALUES (:a /*if :c*/, :c /*end*/) / src/query.sql: HSQL7017: /*if :n*/ must be one item of the list with its comma in front: (a /*if :c*/, c /*end*/) VALUES (:a /*if :c*/, :c /*end*/)

Each optional block in an `INSERT` must wrap a single column (and its matching value) with a leading comma, but this block wraps two.

Fix: Wrap each optional column/value pair in its own block: `(isbn, quantity /*if :n*/, note /*end*/) VALUES (:isbn, :q /*if :n*/, :n /*end*/)`.
