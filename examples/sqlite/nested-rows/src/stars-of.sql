-- @one
SELECT json_group_array(json_object('title', title, 'stars', CAST(stars AS INTEGER)) ORDER BY id) AS posts FROM posts WHERE user_id = :userId
