SELECT number, delay_minutes, coalesce(delay_minutes, 0) AS delay FROM flights ORDER BY number
