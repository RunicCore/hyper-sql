SELECT id, flight, departs, boarded FROM departures WHERE departs > :since ORDER BY departs
