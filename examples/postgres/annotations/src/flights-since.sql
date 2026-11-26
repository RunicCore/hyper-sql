-- @col arrives: Date
-- @param limit: number
SELECT number, status, distance_km, departs, departs + interval '2 hours' AS arrives FROM flights WHERE departs >= :since ORDER BY departs LIMIT :limit
