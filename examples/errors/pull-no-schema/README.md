# Pull no schema

Error: HSQL8001: db/schema.sql not found: set "schema" to the file that holds the DDL

Your configuration points `"schema"` at `db/schema.sql`, but that file doesn't exist.

Fix: Set `"schema"` in `tsconfig.json` to the actual path of your schema DDL file.
