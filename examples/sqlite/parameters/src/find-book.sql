-- @one
-- @param key: string
SELECT isbn, title FROM books WHERE isbn = :key OR title = :key
