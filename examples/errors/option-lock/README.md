# Option lock

Error: tsconfig.json: lock: HSQL9004: lock must be a file path, for example "sql.lock"

The `"lock"` option is set to `5`, but it must be a file path where `hyper-sql pull` reads and writes the lock file.

Fix: Set `"lock": "sql.lock"`, or omit the option to use the default path.
