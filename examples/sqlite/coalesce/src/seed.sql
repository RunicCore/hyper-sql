-- @name addBook
-- @exec
INSERT INTO books (isbn, title, price_cents, discount_cents) VALUES (:isbn, :title, :priceCents, :discountCents)
