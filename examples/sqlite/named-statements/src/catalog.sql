-- @name titles
SELECT title FROM books ORDER BY title

-- @name cheapest
-- @one
SELECT isbn, title, price_cents FROM books ORDER BY price_cents LIMIT 1

-- @name addBook
INSERT INTO books (isbn, title, price_cents) VALUES (:isbn, :title, :priceCents)
