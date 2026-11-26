-- @one
-- @col isbn: string
-- @col title: string
SELECT isbn, title FROM book_cards WHERE isbn = :isbn
