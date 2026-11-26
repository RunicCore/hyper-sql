-- @name addBook
-- @exec
INSERT INTO books (isbn, title, price_cents) VALUES (:isbn, :title, :priceCents)
