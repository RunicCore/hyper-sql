-- @param limit: number
-- @col last_post: string | null
SELECT u.id, u.name, count(p.id) AS posts, max(p.at) AS last_post
FROM users u LEFT JOIN posts p ON p.author_id = u.id
WHERE u.id >= :min
GROUP BY u.id
ORDER BY posts DESC, u.id
LIMIT :limit
