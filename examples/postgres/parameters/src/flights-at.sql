-- @param airport: string
SELECT number, origin, destination FROM flights WHERE origin = :airport OR destination = :airport ORDER BY number
