-- @one
SELECT json_agg(json_build_object('id', id, 'price', price, 'exact', price::text, 'approx', price::float8) ORDER BY id) AS prices
FROM posts WHERE user_id = :userId GROUP BY user_id
