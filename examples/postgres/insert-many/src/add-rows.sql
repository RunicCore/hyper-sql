INSERT INTO items (name, qty) SELECT * FROM unnest(:names::text[], :qtys::int4[]) RETURNING id, name, qty
