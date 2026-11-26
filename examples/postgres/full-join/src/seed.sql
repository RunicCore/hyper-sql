-- @name addAirport
-- @exec
INSERT INTO airports (code, city) VALUES (:code, :city)

-- @name addFlight
-- @exec
INSERT INTO flights (number, origin, destination, seats) VALUES (:number, :origin, :destination, :seats)
