-- @name addSeat
-- @exec
INSERT INTO seats (flight, seat, cabin, upgrade_to) VALUES (:flight, :seat, :cabin, :upgradeTo)
