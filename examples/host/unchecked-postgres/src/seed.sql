-- @name addFlight
-- @exec
INSERT INTO flights (number, origin, destination, seats) VALUES (:number, :origin, :destination, :seats)

-- @name addReport
-- @exec
INSERT INTO reports (name, sql) VALUES (:name, :sql)
