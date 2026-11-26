# Shape nested join

Error: src/query.sql: HSQL4005: a join has a second ON or USING here: write the nested join in brackets, a LEFT JOIN (b JOIN c ON ..) ON ..

Postgres allows chained `JOIN ... JOIN ... ON ... ON ...` without parentheses, which hyper-sql's parser doesn't accept.

Fix: Parenthesize the nested join explicitly: `FROM flights f JOIN (bookings b JOIN passengers p ON p.id = b.passenger_id) ON b.flight_id = f.id`.
