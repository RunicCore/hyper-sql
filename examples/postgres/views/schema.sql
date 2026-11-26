CREATE TABLE authors (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE books (
  isbn text PRIMARY KEY,
  title text NOT NULL,
  author_id integer NOT NULL REFERENCES authors (id),
  price_cents integer NOT NULL
);

-- A view is a table of the lock. Postgres gives every column its type, and every view column may be NULL, also one that reads a NOT NULL
-- table column. A -- @type annotation gives a view column a TS type; the query below drops the null of a column with a -- @col annotation.
CREATE VIEW book_cards AS
SELECT b.isbn, b.title, upper(a.name) AS author, b.price_cents * 2 AS doubled
FROM books b JOIN authors a ON a.id = b.author_id;

-- A materialized view is read the same way. It holds the rows that existed when it was made.
INSERT INTO authors (id, name) VALUES (7, 'Ines Calder');
INSERT INTO books (isbn, title, author_id, price_cents) VALUES ('978-0-00-000007-9', 'Tide Tables', 7, 1800);
CREATE MATERIALIZED VIEW priced AS SELECT isbn, price_cents FROM books WHERE price_cents >= 1000;
