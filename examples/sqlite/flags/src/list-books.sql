SELECT b.isbn, b.title /*on :with_author*/ , a.name AS author /*end*/
FROM books b /*on :with_author*/ LEFT JOIN authors a ON a.id = b.author_id /*end*/
WHERE 1 = 1 /*off :sold_out*/ AND b.stock > 0 /*end*/
ORDER BY b.title
