SELECT f.number, f.seats /*on :with_captain*/ , c.name AS captain /*end*/
FROM flights f /*on :with_captain*/ LEFT JOIN captains c ON c.id = f.captain_id /*end*/
WHERE 1 = 1 /*off :with_small*/ AND f.seats >= 100 /*end*/
ORDER BY f.number
