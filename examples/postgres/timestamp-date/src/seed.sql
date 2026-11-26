-- @name setTimeZone
SELECT set_config('TimeZone', :zone, false)

-- @name addInfiniteDeparture
-- @exec
INSERT INTO departures (flight, departs) VALUES ('KX999', 'infinity')
