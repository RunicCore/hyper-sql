# Parameter type

Error: TS2322: Type 'number' is not assignable to type 'string'.

The SQL query itself is valid, but `:isbn` is compared against `books.isbn` (`TEXT`), so `BookByIsbnParams` expects `isbn: string`. Passing a number in `main.ts` triggers a TypeScript error.

Fix: Pass a string matching the column type: `{ isbn: '978-0-00-000001-7' }`.
