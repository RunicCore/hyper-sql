-- Make stock match the incoming table: update the SKUs that both have, add the new ones and delete those that incoming no longer lists. Postgres 17 added
-- RETURNING to MERGE, with merge_action(): the row says what was done, and it is never null. s.* are the target's columns, with the nullability of the table;
-- i.qty is NOT NULL in incoming, but it is `number | null` here, because the WHEN NOT MATCHED BY SOURCE arm deletes rows that have no incoming row.
MERGE INTO stock s
USING incoming i ON i.sku = s.sku
WHEN MATCHED THEN UPDATE SET qty = i.qty, note = i.label
WHEN NOT MATCHED THEN INSERT (sku, qty, note) VALUES (i.sku, i.qty, i.label)
WHEN NOT MATCHED BY SOURCE THEN DELETE
RETURNING merge_action() AS action, s.sku, s.qty, s.note, i.qty AS incoming_qty
