# Part merge

Error: src/query.sql: HSQL7021: /*if :min*/ is in a MERGE, which takes no optional part: write the MERGE without it, or one named MERGE statement for each form

Optional SQL blocks (`/*if*/`, `/*on*/`, `/*off*/`, `/*sort*/`) aren't supported inside `MERGE` statements because changing branches alters which columns and rows are affected.

Fix: Write the `MERGE` in full without optional blocks, or define separate `-- @name` `MERGE` statements for each variant.
