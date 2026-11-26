-- @col cheap: boolean
SELECT isbn, in_print, signed, price_cents < 1000 AS cheap FROM books WHERE in_print = :in_print ORDER BY isbn
