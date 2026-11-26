CREATE TABLE flights (
  number text PRIMARY KEY,
  origin text NOT NULL,
  destination text NOT NULL,
  seats integer NOT NULL
);

CREATE TABLE reports (
  name text PRIMARY KEY,
  sql text NOT NULL
);
