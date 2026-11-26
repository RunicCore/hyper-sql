# Annotation check column

Error: schema.sql: HSQL3017: column books.price_cents is INTEGER, and the check form reads JSON text: write the annotation on a TEXT (SQLite) or json or jsonb (Postgres) column, or write it without check

The `check` form of `-- @type` parses and validates JSON text, so it can't be placed on an `INTEGER` column like `price_cents`.

Fix: Use `check` only on a `TEXT` (SQLite) or `json`/`jsonb` (Postgres) column, or drop the `check` clause.
