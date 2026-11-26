SELECT title FROM books WHERE price_cents > 0 /*if :a*/ AND title = :a /*if :b*/ AND price_cents <= :b /*end*/ /*end*/
