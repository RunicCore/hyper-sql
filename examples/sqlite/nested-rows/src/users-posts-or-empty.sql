SELECT u.id, u.name,
  (SELECT json_group_array(json_object('id', p.id, 'title', p.title) ORDER BY p.id) FROM posts p WHERE p.user_id = u.id) AS posts
FROM users u
ORDER BY u.id
