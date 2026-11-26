# Annotation second name

Error: src/query.sql: HSQL3004: second statement named titles

Two statements in the same file are both named `titles`. Each `-- @name` becomes an exported function, so names must be unique within a file.

Fix: Rename the second statement or remove the duplicate.
