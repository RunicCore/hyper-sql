-- One row in, as an upsert: set the quantity of a SKU, or add the SKU when it is new. Postgres 15 added MERGE. Each arm assigns to the target, so :qty and :sku
-- take the type of stock.qty and stock.sku (and its DDL annotations). With no RETURNING the call gives { changes }.
MERGE INTO stock s
USING (SELECT 1) AS one ON s.sku = :sku
WHEN MATCHED THEN UPDATE SET qty = :qty
WHEN NOT MATCHED THEN INSERT (sku, qty) VALUES (:sku, :qty)
