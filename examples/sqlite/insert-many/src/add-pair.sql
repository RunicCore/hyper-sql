INSERT INTO items (name, qty) VALUES (:firstName, :firstQty), (:secondName, :secondQty) RETURNING id, name, qty
