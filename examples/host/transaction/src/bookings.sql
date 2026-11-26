-- @name addFlight
INSERT INTO flights (number, seats) VALUES (:number, :seats)

-- @name addBooking
INSERT INTO bookings (id, flight, passenger) VALUES (:id, :flight, :passenger)

-- @name countBookings
-- @one
SELECT count(*)::integer AS n FROM bookings
