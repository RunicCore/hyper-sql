SELECT price_cents, count(*) AS n FROM books
WHERE price_cents < CAST(:below AS INTEGER)
GROUP BY price_cents
HAVING count(*) >= :atLeast
ORDER BY price_cents
