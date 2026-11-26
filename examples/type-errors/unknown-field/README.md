# Unknown field

Error: TS2561: Object literal may only specify known properties, but 'isbnn' does not exist in type 'BookByIsbnParams'. Did you mean to write 'isbn'?

The SQL query itself is valid, with a single parameter `:isbn`, so passing `isbnn` in `main.ts` is caught as an unknown property by TypeScript.

Fix: Use the exact parameter name from the `.sql` file: `{ isbn: ... }`.
