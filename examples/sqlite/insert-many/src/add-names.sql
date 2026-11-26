INSERT INTO items (name) SELECT value FROM json_each(:names) RETURNING id, name, qty
