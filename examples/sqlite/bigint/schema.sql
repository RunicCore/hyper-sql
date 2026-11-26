CREATE TABLE titles (
  isbn TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  copies INTEGER NOT NULL, -- @type bigint
  editions INTEGER NOT NULL
) STRICT;
