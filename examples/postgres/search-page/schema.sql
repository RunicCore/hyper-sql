CREATE TABLE captains (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE flights (
  number text PRIMARY KEY,
  seats integer NOT NULL,
  captain_id integer REFERENCES captains (id)
);
