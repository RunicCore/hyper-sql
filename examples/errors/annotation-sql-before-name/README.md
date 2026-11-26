# Annotation sql before name

Error: src/query.sql: HSQL3007: SQL before the first @name: start the statement with -- @name x

Once a file uses `-- @name`, every statement in that file must be named. Here a SQL statement appears before the first `-- @name`.

Fix: Add `-- @name <name>` above the first statement, or remove the extra SQL.
