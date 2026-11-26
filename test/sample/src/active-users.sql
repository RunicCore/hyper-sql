-- @col active: boolean
SELECT id, active FROM users WHERE id IN (SELECT value FROM json_each(:ids)) ORDER BY id
