-- @name addCaptain
-- @exec
INSERT INTO captains (id, name) VALUES (:id, :name)

-- @name addFlight
-- @exec
INSERT INTO flights (number, seats, captain_id) VALUES (:number, :seats, :captainId)
