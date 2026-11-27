# Annotation second write

Error: src/query.sql: HSQL3021: second @write annotation: keep only one

A statement can only have one `-- @write` annotation, but this query specifies two.

Fix: Remove the duplicate `-- @write` annotation and keep only one.
