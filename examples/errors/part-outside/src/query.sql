SELECT title FROM books WHERE price_cents > 0 /*if :min*/ AND price_cents >= :min AND price_cents <= :max /*end*/ AND price_cents <> :max
