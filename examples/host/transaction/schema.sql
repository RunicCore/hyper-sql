CREATE TABLE flights (
  number text PRIMARY KEY,
  seats integer NOT NULL
);

CREATE TABLE bookings (
  id integer PRIMARY KEY,
  flight text NOT NULL REFERENCES flights (number),
  passenger text NOT NULL
);
