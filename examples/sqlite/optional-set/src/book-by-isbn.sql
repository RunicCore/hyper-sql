-- @one
SELECT isbn, title, blurb, price_cents, revision FROM books WHERE isbn = :isbn
