SELECT a.city, f.number FROM airports a LEFT JOIN flights f ON f.origin = a.code ORDER BY a.code, f.number
