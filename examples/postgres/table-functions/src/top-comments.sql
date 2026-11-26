-- @col body: string
SELECT p.id, c.body, c.likes
FROM posts p
CROSS JOIN LATERAL (SELECT body, likes FROM comments WHERE post_id = p.id ORDER BY likes DESC LIMIT 2) c
ORDER BY p.id, c.likes DESC
