SELECT f.number, (SELECT max(b.passengers) FROM bookings b WHERE b.flight = f.number) AS biggest FROM flights f ORDER BY f.number
