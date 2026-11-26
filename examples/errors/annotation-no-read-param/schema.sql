CREATE TABLE flights (
  id integer PRIMARY KEY,
  code text NOT NULL,
  departs_at timestamptz NOT NULL,
  seats integer NOT NULL,
  tags jsonb[] NOT NULL
);

CREATE TABLE passengers (
  id integer PRIMARY KEY,
  name text NOT NULL
);

CREATE TABLE bookings (
  id integer PRIMARY KEY,
  flight_id integer NOT NULL REFERENCES flights (id),
  passenger_id integer NOT NULL REFERENCES passengers (id)
);
