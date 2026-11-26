-- @name addFlights
-- @exec
INSERT INTO flights (number, stops, legs) VALUES
  ('KX101', '{KEF,LIS}', '{1,2}'),
  ('KX230', '{}', '{}'),
  ('KX305', '{LIS,NULL,"NULL"}', '{3,NULL}'),
  ('KX410', '{"a,b","x\"y"}', '{}')
