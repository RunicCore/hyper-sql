CREATE TABLE flights (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  number text NOT NULL UNIQUE,
  destination text NOT NULL,
  seats integer NOT NULL DEFAULT 150
);
