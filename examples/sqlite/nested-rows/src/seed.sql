-- @name addUser
-- @exec
INSERT INTO users (id, name) VALUES (:id, :name)

-- @name addPost
-- @exec
INSERT INTO posts (id, user_id, title, note, stars, public) VALUES (:id, :userId, :title, :note, :stars, :public)
