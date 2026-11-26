CREATE TABLE airports (
  code text PRIMARY KEY,
  city text NOT NULL
);

CREATE TABLE flights (
  number text PRIMARY KEY,
  origin text NOT NULL REFERENCES airports (code),
  destination text NOT NULL REFERENCES airports (code),
  seats integer NOT NULL
);

CREATE TABLE bookings (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  flight text NOT NULL REFERENCES flights (number),
  passengers integer NOT NULL
);
