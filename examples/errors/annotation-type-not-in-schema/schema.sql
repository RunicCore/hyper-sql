CREATE TABLE authors (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL
) STRICT;

CREATE TABLE books (
  isbn TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  author_id INTEGER NOT NULL REFERENCES authors (id),
  price_cents INTEGER NOT NULL
) STRICT;

CREATE TABLE scratch (
  id INTEGER PRIMARY KEY, -- @type ScratchId from './types.ts'
  name TEXT
) STRICT;
DROP TABLE scratch;
