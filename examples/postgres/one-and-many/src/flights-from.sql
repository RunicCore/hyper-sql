-- @many
SELECT number, destination, seats FROM flights WHERE origin = :origin ORDER BY number
