-- @name addUser
-- @exec
INSERT INTO users (id, name) VALUES (:id, :name)

-- @name addPost
-- @exec
INSERT INTO posts (id, user_id, title, views, price, posted_at) VALUES (:id, :userId, :title, :views, :price, :postedAt)

-- @name addHugePost
-- @exec
INSERT INTO posts (id, user_id, title, views, price) VALUES (9, 1, 'Viral', 9007199254740993, 1)
