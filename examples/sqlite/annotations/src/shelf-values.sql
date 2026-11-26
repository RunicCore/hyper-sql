-- @col shelf_value: number
-- @param minValue: number
SELECT isbn, binding, price_cents * stock AS shelf_value FROM books WHERE price_cents * stock >= :minValue ORDER BY isbn LIMIT :limit
