# Option not object

Error: tsconfig.json: HSQL9001: options must be an object: { "dialect": "sqlite" | "postgres", "schema": "db/schema.sql", "lock": "sql.lock" }

The `"options"` field of hyper-sql's `contentMappers` entry in `tsconfig.json` is set to the string `"sqlite"` instead of an options object.

Fix: Write `options` as an object: `"options": { "dialect": "sqlite", "schema": "schema.sql" }`.
