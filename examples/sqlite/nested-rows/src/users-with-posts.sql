SELECT u.id, u.name,
  json_group_array(json_object('id', p.id, 'title', p.title, 'note', p.note, 'public', p.public, 'kind', 'post') ORDER BY p.id) AS posts
FROM users u JOIN posts p ON p.user_id = u.id
GROUP BY u.id
ORDER BY u.id
