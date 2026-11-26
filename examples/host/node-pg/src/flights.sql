-- @name addFlight
INSERT INTO flights (number, price, departs) VALUES (:number, :price, :departs)

-- @name flightByNumber
-- @one
SELECT id, number, price, departs FROM flights WHERE number = :number

-- @name countFlights
-- @one
SELECT count(*) AS n FROM flights
