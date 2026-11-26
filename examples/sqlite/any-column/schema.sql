CREATE TABLE book_facts (
  id INTEGER PRIMARY KEY,
  isbn TEXT NOT NULL,
  fact TEXT NOT NULL,
  value ANY
) STRICT;
