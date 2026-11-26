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

-- A view is a table of the lock. A column that is a bare table column has that column's type, and every view column may be NULL. SQLite gives
-- an expression no type, so the column of an expression needs its -- @type annotation.
CREATE VIEW book_cards AS
SELECT
  b.isbn,
  b.title,
  upper(a.name) AS author, -- @type string
  b.price_cents * 2 AS doubled -- @type number
FROM books b JOIN authors a ON a.id = b.author_id;
