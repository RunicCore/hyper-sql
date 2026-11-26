# Typing duplicate

Error: src/query.sql: HSQL5005: two output columns are named isbn: give one of them an alias, AS another_name

The query outputs two columns named `isbn`. Because each row decodes into a TypeScript object, duplicate column names would overwrite each other.

Fix: Alias one of the columns: `SELECT b.isbn, o.isbn AS order_isbn`.
