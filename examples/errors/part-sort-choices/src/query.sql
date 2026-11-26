WITH x AS (SELECT title FROM books ORDER BY /*sort :s a = title | b = isbn*/ title /*end*/ LIMIT 5) SELECT title FROM x ORDER BY /*sort :s a = title | c = title DESC*/ title /*end*/
