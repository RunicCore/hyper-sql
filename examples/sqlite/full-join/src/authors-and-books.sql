SELECT a.name, b.title FROM authors a FULL JOIN books b ON b.author_id = a.id ORDER BY b.title
