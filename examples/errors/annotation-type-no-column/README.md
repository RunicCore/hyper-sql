# Annotation type no column

Error: schema.sql: HSQL3008: @type is on no column: write it on the line where the column starts

A `-- @type` annotation in `schema.sql` must sit on the line where its column definition starts, but this one appears after the table definition with no column attached.

Fix: Move the `-- @type` annotation onto the column's starting line, or remove it.
