SELECT number, origin, destination, seats, gate FROM flights
WHERE 1 = 1
  /*if :origin*/ AND origin = :origin /*end*/
  /*if :max_seats*/ AND seats <= :max_seats /*end*/
  /*if :gate*/ AND gate = :gate /*end*/
ORDER BY number
