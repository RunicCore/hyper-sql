CREATE TABLE authors (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL
) STRICT;

CREATE TABLE books (
  isbn TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  author_id INTEGER NOT NULL REFERENCES authors (id),
  price_cents INTEGER NOT NULL,
  meta TEXT
) STRICT;

CREATE TABLE orders (
  id INTEGER PRIMARY KEY,
  isbn TEXT NOT NULL REFERENCES books (isbn),
  quantity INTEGER NOT NULL,
  note TEXT
) STRICT;
