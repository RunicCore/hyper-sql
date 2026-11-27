# Option column case

Error: tsconfig.json: columnCase: HSQL9008: columnCase must be "preserve" or "camel": "camel" turns snake_case output column names into camelCase

The `"columnCase"` option is set to `"snake"`, but it only accepts `"preserve"` (default) or `"camel"`.

Fix: Set `"columnCase": "camel"`, or remove the option to keep database column names as-is.
