# Annotation no read param

Error: src/query.sql: HSQL3020: parameter tags: the run time has no bind for its type (a Postgres array whose elements are not numbers, text, booleans or enum labels): pass the elements as text and cast, :tags::text[]

`:tags` is compared against a Postgres `jsonb[]` column. hyper-sql binds array parameters for numbers, strings, booleans, and enums, but not arrays of JSON.

Fix: Pass the elements as a text array and cast in SQL: `:tags::text[]::jsonb[]`.
