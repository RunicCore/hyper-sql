CREATE TABLE departures (
  id integer GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  flight text NOT NULL,
  departs timestamptz NOT NULL,
  boarded timestamp
);
