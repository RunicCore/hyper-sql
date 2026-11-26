SELECT isbn, title FROM books WHERE isbn IN (SELECT value FROM json_each(:isbns)) ORDER BY isbn
