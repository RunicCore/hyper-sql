SELECT p.id, j.key, j.value, j.type FROM posts p, json_each(p.tags) j ORDER BY p.id, j.key
