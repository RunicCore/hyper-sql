CREATE TABLE books (
  isbn TEXT PRIMARY KEY,
  title TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  in_print INTEGER NOT NULL, -- @type boolean
  signed INTEGER -- @type boolean
) STRICT;
