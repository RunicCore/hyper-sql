-- @col biggest: number | null
SELECT b.title, (SELECT max(o.qty) FROM orders o WHERE o.isbn = b.isbn) AS biggest FROM books b ORDER BY b.title
