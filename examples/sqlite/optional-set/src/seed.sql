-- @name addBook
-- @exec
INSERT INTO books (isbn, title, blurb, price_cents) VALUES (:isbn, :title, :blurb, :priceCents)
