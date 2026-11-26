WITH booked AS (
  SELECT DISTINCT flight FROM bookings
)
SELECT f.number, booked.flight AS booked_flight FROM flights f LEFT JOIN booked ON booked.flight = f.number ORDER BY f.number
