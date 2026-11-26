-- @one
-- @col flights: number
-- @col total_seats: number | null
SELECT count(*) AS flights, sum(seats) AS total_seats, max(seats) AS top_seats FROM flights
