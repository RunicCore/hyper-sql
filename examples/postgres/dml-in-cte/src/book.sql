WITH booked AS (
  INSERT INTO bookings (flight, passenger) VALUES (:flight, :passenger) RETURNING id, flight, seat
)
SELECT b.id, b.flight, b.seat, f.destination FROM booked b JOIN flights f ON f.number = b.flight
