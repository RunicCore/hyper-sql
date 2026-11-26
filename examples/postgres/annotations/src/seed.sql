-- @name addFlight
-- @exec
INSERT INTO flights (number, status, distance_km, departs) VALUES (:number, :status, :distanceKm, :departs)

-- @name divertFlight
-- @exec
UPDATE flights SET status = 'diverted' WHERE number = :number
