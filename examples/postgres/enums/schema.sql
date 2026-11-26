CREATE TYPE cabin AS ENUM ('economy', 'premium', 'business');

CREATE TABLE seats (
  flight text NOT NULL,
  seat text NOT NULL,
  cabin cabin NOT NULL,
  upgrade_to cabin,
  PRIMARY KEY (flight, seat)
);
