-- @one
SELECT json_agg(json_build_object('id', id, 'title', title) ORDER BY id) AS posts
FROM posts WHERE user_id = :userId GROUP BY ROLLUP (user_id)
