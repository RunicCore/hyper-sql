-- @exec
INSERT INTO post_tags (post_id, tag_id) SELECT :postId, value FROM json_each(:tagIds)
