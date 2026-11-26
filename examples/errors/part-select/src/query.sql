-- @param n: number
-- @col bumped: number
SELECT title /*if :n*/, price_cents + :n AS bumped /*end*/ FROM books
