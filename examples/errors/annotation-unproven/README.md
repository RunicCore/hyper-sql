# Annotation unproven

Error: src/query.sql: HSQL3018: the annotation's type is not proven by the database type: write the type itself, a brand over it or a union of string or number literals, and write boolean, Date or the JSON check form in the annotation itself

The annotation declares `:key` as `number`, but `isbn` is a `TEXT` column (`string`). Annotations can narrow or brand a compatible type, but can't change it to an unrelated primitive.

Fix: Match the column's underlying type: `-- @param key: string`.
