-- @col value: string
SELECT p.id, j.value FROM posts p, json_each(p.tags) j WHERE j.type = 'text' ORDER BY p.id, j.key
