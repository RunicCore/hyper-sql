SELECT number, seats FROM flights WHERE number = ANY(:numbers) ORDER BY number
