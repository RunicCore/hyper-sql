-- @name addAuthor
-- @exec
INSERT INTO authors (id, name) VALUES (:id, :name)

-- @name addBook
-- @exec
INSERT INTO books (isbn, title, price_cents, author_id) VALUES (:isbn, :title, :priceCents, :authorId)

-- @name addOrder
-- @exec
INSERT INTO orders (isbn, qty) VALUES (:isbn, :qty)
