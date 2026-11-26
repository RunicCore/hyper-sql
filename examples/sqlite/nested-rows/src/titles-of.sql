-- @one
SELECT json_group_array(title) AS titles FROM posts WHERE user_id = :userId
