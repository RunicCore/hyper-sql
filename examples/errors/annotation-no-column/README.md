# Annotation no column

Error: src/query.sql: HSQL3013: no column price in query

The query has a `-- @col price` annotation, but it doesn't select any output column named `price`.

Fix: Target an actual output column (such as `-- @col title: string`), or remove the unused annotation.
