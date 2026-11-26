-- @one
-- @col total_cents: number | null
-- @col top_cents: number | null
SELECT count(*) AS books, sum(price_cents) AS total_cents, max(price_cents) AS top_cents FROM books
