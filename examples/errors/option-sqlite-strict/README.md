# Option sqlite strict

Error: tsconfig.json: sqliteStrict: HSQL9007: sqliteStrict must be true or false: false lets the SQLite pull accept a table that is not STRICT

The `"sqliteStrict"` option is set to `"no"`, but it expects a boolean (`true` by default rejects non-`STRICT` SQLite tables; `false` allows them).

Fix: Set `"sqliteStrict": false`, or remove the option to keep the default.
