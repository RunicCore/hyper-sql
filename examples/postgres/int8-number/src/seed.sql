-- @name addFlight
-- @exec
INSERT INTO flights (number, distance_mm) VALUES (:number, :distanceMm)

-- @name addFarFlight
-- @exec
INSERT INTO flights (number, distance_mm) VALUES ('KX777', 9007199254740993)
