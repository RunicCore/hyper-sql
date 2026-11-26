-- @param limit: number
-- @param offset: number
SELECT f.number, f.seats /*on :with_captain*/ , c.name AS captain /*end*/
FROM flights f /*on :with_captain*/ LEFT JOIN captains c ON c.id = f.captain_id /*end*/
WHERE 1 = 1
  /*if :number*/ AND f.number LIKE :number /*end*/
  /*if :min_seats*/ AND f.seats >= :min_seats /*end*/
ORDER BY /*sort :order number = f.number | emptiest = f.seats, f.number | fullest = f.seats DESC, f.number*/ f.number /*end*/
LIMIT :limit OFFSET :offset
