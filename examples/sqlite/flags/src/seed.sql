-- @name addAuthor
-- @exec
INSERT INTO authors (id, name) VALUES (:id, :name)

-- @name addBook
-- @exec
INSERT INTO books (isbn, title, price_cents, stock, author_id) VALUES (:isbn, :title, :priceCents, :stock, :authorId)
