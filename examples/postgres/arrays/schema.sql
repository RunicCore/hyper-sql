CREATE TABLE flights (
  number text PRIMARY KEY,
  stops text[] NOT NULL,
  legs int4[] NOT NULL
);
