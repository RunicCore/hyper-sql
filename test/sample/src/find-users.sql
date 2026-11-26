-- @param limit: number
SELECT id, name /*on :withBio*/ , bio /*end*/ FROM users
WHERE 1 = 1
  /*if :name*/ AND name = :name /*end*/
  /*if :ids*/ AND id IN (SELECT value FROM json_each(:ids)) /*end*/
ORDER BY /*sort :order byId = id | byName = name, id*/ id /*end*/
LIMIT :limit
