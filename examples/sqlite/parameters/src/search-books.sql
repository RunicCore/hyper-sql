SELECT isbn, title, price_cents FROM books
WHERE title LIKE '%' || :text || '%'
  AND price_cents BETWEEN :low AND :high
  AND (price_cents, title) > (:afterPrice, :afterTitle)
ORDER BY price_cents, title
LIMIT :limit OFFSET :skip
