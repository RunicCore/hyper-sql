SELECT id, title FROM posts WHERE tags && :tags ORDER BY id
