SELECT p.id, t.tag FROM posts p, unnest(p.tags) AS t(tag) ORDER BY p.id, t.tag
