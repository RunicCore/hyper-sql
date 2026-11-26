SELECT o.id, b.title FROM orders o JOIN books b USING (isbn)
