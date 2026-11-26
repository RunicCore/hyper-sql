-- @col seats: number | null
-- @col is_total: number
SELECT destination, sum(seats) AS seats, grouping(destination) AS is_total FROM flights GROUP BY ROLLUP (destination) ORDER BY grouping(destination), destination
