CREATE TABLE flights (
  number text PRIMARY KEY,
  status text NOT NULL, -- @type 'scheduled' | 'delayed' | 'cancelled'
  distance_km bigint NOT NULL, -- @type number
  departs timestamptz NOT NULL -- @type Date
);
