WITH ordered AS (
  SELECT DISTINCT isbn FROM orders
)
SELECT b.title, ordered.isbn AS ordered_isbn FROM books b LEFT JOIN ordered ON ordered.isbn = b.isbn ORDER BY b.title
