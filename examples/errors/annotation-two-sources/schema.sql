CREATE TABLE authors (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL
) STRICT;

CREATE TABLE books (
  isbn TEXT PRIMARY KEY, -- @type Code from './a.ts'
  title TEXT NOT NULL, -- @type Code from './b.ts'
  author_id INTEGER NOT NULL REFERENCES authors (id),
  price_cents INTEGER NOT NULL
) STRICT;
