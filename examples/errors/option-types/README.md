# Option types

Error: tsconfig.json: types: HSQL9006: types must be an object that sets int8 to "bigint" or "number" and timestamp to "string" or "Date", for example { "int8": "number", "timestamp": "Date" }

The `"types"` option only accepts `"int8": "bigint" | "number"` and `"timestamp": "string" | "Date"`, so `"int"` isn't valid.

Fix: Use a supported value, such as `"types": { "int8": "number" }`.
