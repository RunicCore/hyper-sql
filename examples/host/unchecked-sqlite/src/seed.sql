-- @name addBook
-- @exec
INSERT INTO books (isbn, title, price_cents) VALUES (:isbn, :title, :priceCents)

-- @name addReport
-- @exec
INSERT INTO reports (name, sql) VALUES (:name, :sql)
