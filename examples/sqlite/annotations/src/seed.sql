-- @name addBooks
-- @exec
INSERT INTO books (isbn, title, binding, price_cents, stock) VALUES
  ('978-0-00-000001-7', 'The Salt Road', 'paperback', 1450, 3),
  ('978-0-00-000002-4', 'Night Ferries', 'hardcover', 990, 0),
  ('978-0-00-000003-1', 'Harbour Lights', 'hardcover', 2200, 2)

-- @name boxBook
-- @exec
UPDATE books SET binding = 'boxed' WHERE title = :title
