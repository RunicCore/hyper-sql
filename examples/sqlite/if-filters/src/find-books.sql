SELECT isbn, title, price_cents, author_id FROM books
WHERE 1 = 1
  /*if :title*/ AND title LIKE :title /*end*/
  /*if :max_cents*/ AND price_cents <= :max_cents /*end*/
  /*if :author_id*/ AND author_id = :author_id /*end*/
ORDER BY title
