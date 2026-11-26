-- @many
SELECT isbn, title FROM books WHERE author_id = :authorId ORDER BY title
