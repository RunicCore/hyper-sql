SELECT number, seats FROM flights WHERE seats = ANY(:seats) ORDER BY number
