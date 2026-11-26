SELECT title, discount_cents, coalesce(discount_cents, 0) AS discount FROM books ORDER BY title
