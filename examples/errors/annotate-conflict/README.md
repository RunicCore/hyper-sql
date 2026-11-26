# Annotate conflict

Error: src/query.sql: HSQL6008: parameter key: its uses give different types; add -- @param key: <type>

`:key` is compared against both a `TEXT` column and an `INTEGER` column in the same query, so its type is ambiguous.

Fix: Use two separate parameters, or declare the intended type explicitly with `-- @param key: string`.
