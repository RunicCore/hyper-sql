INSERT INTO titles (isbn, title, copies, editions) VALUES (:isbn, :title, :copies, :editions) RETURNING isbn, title, copies, editions
