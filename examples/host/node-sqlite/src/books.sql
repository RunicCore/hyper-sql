-- @name addBook
INSERT INTO books (isbn, title, price_cents) VALUES (:isbn, :title, :priceCents)

-- @name bookById
-- @one
SELECT id, isbn, title, price_cents FROM books WHERE id = :id
