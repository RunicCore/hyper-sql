-- @name addBook
-- @exec
INSERT INTO books (isbn, title, price_cents, in_print, signed) VALUES (:isbn, :title, :priceCents, :inPrint, :signed)
