SELECT title FROM books WHERE price_cents > 0 /*if :max extra*/ AND price_cents <= :max /*end*/
