-- @exec
INSERT INTO stock (item, qty)
SELECT t.item, t.qty FROM unnest(:items::int8[], :qtys::int4[]) AS t(item, qty)
