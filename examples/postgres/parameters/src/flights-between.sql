SELECT number, seats FROM flights WHERE seats >= :min AND seats <= :max ORDER BY seats, number
