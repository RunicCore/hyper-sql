INSERT INTO flights (number, destination) VALUES (:number, :destination) RETURNING id, number, seats
