SELECT a.city, f.number FROM airports a FULL JOIN flights f ON f.origin = a.code ORDER BY a.city, f.number
