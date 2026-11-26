MERGE INTO stock s
USING incoming i ON s.sku = i.sku /*if :min*/ AND i.qty >= :min /*end*/
WHEN MATCHED THEN UPDATE SET qty = i.qty
