CREATE TABLE flights (
  number text PRIMARY KEY,
  destination text NOT NULL,
  gate text,
  seats integer NOT NULL,
  revision integer NOT NULL DEFAULT 0
);
