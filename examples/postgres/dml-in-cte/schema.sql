CREATE TABLE flights (
  number text PRIMARY KEY,
  destination text NOT NULL
);

CREATE TABLE bookings (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  flight text NOT NULL REFERENCES flights (number),
  passenger text NOT NULL,
  seat text
);
