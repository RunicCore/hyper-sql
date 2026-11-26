INSERT INTO books (isbn, title /*if :price_cents*/, price_cents /*end*/ /*if :stock*/, stock /*end*/)
VALUES (:isbn, :title /*if :price_cents*/, :price_cents /*end*/ /*if :stock*/, :stock /*end*/)
RETURNING isbn, title, price_cents, stock
