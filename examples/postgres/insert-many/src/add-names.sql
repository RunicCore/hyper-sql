INSERT INTO items (name) SELECT unnest(:names::text[]) RETURNING id, name, qty
