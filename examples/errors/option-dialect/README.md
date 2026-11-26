# Option dialect

Error: tsconfig.json: dialect: HSQL9002: dialect is required and must be "sqlite" or "postgres"

The `options` object in `tsconfig.json` is missing `"dialect"`, so hyper-sql doesn't know whether to target SQLite or Postgres.

Fix: Add `"dialect": "sqlite"` (or `"postgres"`) to your hyper-sql options.
