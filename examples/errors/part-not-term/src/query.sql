-- @param n: number
SELECT title FROM books WHERE price_cents > 0 /*if :n*/ + :n /*end*/
