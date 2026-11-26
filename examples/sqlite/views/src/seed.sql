-- @name addAuthor
-- @exec
INSERT INTO authors (id, name) VALUES (:id, :name)

-- @name addBook
-- @exec
INSERT INTO books (isbn, title, author_id, price_cents) VALUES (:isbn, :title, :authorId, :priceCents)
