CREATE TABLE airports (
  code text PRIMARY KEY,
  city text NOT NULL
);

CREATE TABLE flights (
  number text PRIMARY KEY,
  origin text REFERENCES airports (code),
  destination text NOT NULL REFERENCES airports (code),
  seats integer NOT NULL
);
