# Option schema

Error: tsconfig.json: schema: HSQL9003: schema must be a file path, for example "db/schema.sql"

The `"schema"` option is set to `5`, but it must be a file path pointing to your schema DDL file.

Fix: Set `"schema"` to a path string, such as `"schema": "schema.sql"`.
