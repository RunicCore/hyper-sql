# Row field

Error: TS2339: Property 'author' does not exist on type 'BookByIsbnRow'.

The SQL query itself is valid, but it only selects `isbn` and `title`, so `BookByIsbnRow` doesn't have an `author` property. Accessing `author` in `main.ts` triggers a TypeScript error.

Fix: Add the missing column to the `SELECT` list in your `.sql` file and re-run `hyper-sql pull`, or only read fields that the query selects.
