# Option unknown

Error: tsconfig.json: journal: HSQL9005: unknown option: the options are dialect, schema, lock, sqliteStrict, columnCase and types

The `options` object includes an unrecognized key (`"journal"`). hyper-sql only accepts `dialect`, `schema`, `lock`, `sqliteStrict`, `columnCase`, and `types`.

Fix: Remove `"journal"` or fix its spelling to one of the supported option names.
