SELECT b.isbn, b.title, b.price_cents /*on :with_author*/ , a.name AS author /*end*/
FROM books b /*on :with_author*/ LEFT JOIN authors a ON a.id = b.author_id /*end*/
WHERE 1 = 1
  /*if :title*/ AND b.title LIKE :title /*end*/
  /*if :max_cents*/ AND b.price_cents <= :max_cents /*end*/
ORDER BY /*sort :order title = b.title, b.isbn | cheapest = b.price_cents, b.isbn | priciest = b.price_cents DESC, b.isbn*/ b.title, b.isbn /*end*/
LIMIT :limit OFFSET :offset
