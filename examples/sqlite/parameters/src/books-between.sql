SELECT title, price_cents FROM books WHERE price_cents >= :min AND price_cents <= :max ORDER BY price_cents
