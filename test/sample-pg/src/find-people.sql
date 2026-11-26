-- @param limit: number
SELECT id, name /*on :withAge*/ , age /*end*/ FROM people
WHERE true
  /*if :name*/ AND name = :name /*end*/
  /*if :ids*/ AND id = ANY(:ids) /*end*/
ORDER BY /*sort :order byId = id | byName = name, id*/ id /*end*/
LIMIT :limit
