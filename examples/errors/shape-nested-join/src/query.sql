SELECT f.code, p.name FROM flights f JOIN bookings b JOIN passengers p ON p.id = b.passenger_id ON b.flight_id = f.id
