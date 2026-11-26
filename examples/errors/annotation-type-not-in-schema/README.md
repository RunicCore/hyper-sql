# Annotation type not in schema

Error: schema.sql: HSQL3009: no column scratch.id in the schema: run hyper-sql pull, or write the annotation on a column that the lock has

`schema.sql` attaches `-- @type` to `scratch.id`, but the `scratch` table is dropped later in the file, so it doesn't exist in `sql.lock`.

Fix: Attach `-- @type` only to columns on tables that remain in the schema, or remove the annotation.
