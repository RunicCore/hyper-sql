-- @one
-- @col isbn: string
SELECT isbn, title FROM book_cards WHERE isbn = :isbn
