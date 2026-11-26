# Annotation no param

Error: src/query.sql: HSQL3014: no parameter :key in query

The query has a `-- @param key` annotation, but `:key` isn't used anywhere in the SQL.

Fix: Use `:key` in the query (for example `WHERE isbn = :key`), or remove the unused annotation.
