-- @name addBrokenAuthors
-- @exec
INSERT INTO authors (name, profile) VALUES ('Tomas Reyes', '{bad'), ('Ines Vale', '{"website":1,"genres":[]}')
