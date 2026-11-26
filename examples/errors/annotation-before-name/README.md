# Annotation before name

Error: src/query.sql: HSQL3006: annotation before the first @name

In a multi-statement file, each statement's annotations must appear after its `-- @name` line. Here `-- @one` appears before the first `-- @name`, so it isn't attached to any statement.

Fix: Move `-- @name titles` above `-- @one`.
