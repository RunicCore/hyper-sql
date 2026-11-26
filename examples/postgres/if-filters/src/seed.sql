-- @name addFlight
-- @exec
INSERT INTO flights (number, origin, destination, seats, gate) VALUES (:number, :origin, :destination, :seats, :gate)
