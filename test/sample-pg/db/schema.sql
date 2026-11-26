CREATE TYPE mood AS ENUM ('sad', 'ok', 'happy');

CREATE TABLE people (
  id      bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name    text NOT NULL,
  age     int4,
  score   float8,
  active  bool NOT NULL DEFAULT true,
  balance numeric NOT NULL DEFAULT 0,
  born    date,
  seen    timestamptz NOT NULL DEFAULT now(),
  prefs   jsonb, -- @type Prefs check isPrefs from '../src/settings.ts'
  extra   jsonb,
  feeling mood NOT NULL DEFAULT 'ok',
  tags    text[]
);
