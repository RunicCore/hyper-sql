INSERT INTO books (title, price_cents) VALUES (:title, :price_cents) RETURNING id, title, stock
