# Annotation no read

Error: src/query.sql: HSQL3019: column tags: the run time has no read for its type (a Postgres array of json or jsonb): select it as JSON, to_jsonb(tags), or as text, tags::text

`tags` is a Postgres `jsonb[]` column. hyper-sql decodes arrays of primitives and enums, but doesn't have a built-in decoder for arrays of JSON.

Fix: Select it as JSON with `to_jsonb(tags)` or cast it to text with `tags::text`.
