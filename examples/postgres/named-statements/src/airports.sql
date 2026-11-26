-- @name cities
SELECT city FROM airports ORDER BY city

-- @name firstByCode
-- @one
SELECT code, city FROM airports ORDER BY code LIMIT 1

-- @name addAirport
INSERT INTO airports (code, city) VALUES (:code, :city)
