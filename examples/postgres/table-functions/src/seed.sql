-- @name addPost
-- @exec
INSERT INTO posts (id, title, tags) VALUES (:id, :title, :tags)

-- @name addComment
-- @exec
INSERT INTO comments (id, post_id, body, likes) VALUES (:id, :postId, :body, :likes)
