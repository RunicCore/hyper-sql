SELECT title FROM books WHERE price_cents > 0 /*if :p*/ AND price_cents <= :p ORDER BY title /*end*/
