CREATE TABLE flights (
  number text PRIMARY KEY,
  destination text NOT NULL,
  seats integer NOT NULL DEFAULT 150,
  gate text,
  status text NOT NULL DEFAULT 'scheduled'
);
