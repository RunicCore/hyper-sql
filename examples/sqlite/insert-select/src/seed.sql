-- @name addPost
-- @exec
INSERT INTO posts (id, title) VALUES (:id, :title)

-- @name addTag
-- @exec
INSERT INTO tags (id, label) VALUES (:id, :label)
