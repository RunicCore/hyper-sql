SELECT u.id, u.name,
  json_agg(json_build_object('id', p.id, 'title', p.title, 'views', p.views, 'posted_at', p.posted_at) ORDER BY p.id) AS posts
FROM users u JOIN posts p ON p.user_id = u.id
GROUP BY u.id
ORDER BY u.id
