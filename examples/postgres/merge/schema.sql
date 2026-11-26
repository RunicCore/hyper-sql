CREATE TABLE stock (
  sku text PRIMARY KEY,
  qty integer NOT NULL,
  note text
);

CREATE TABLE incoming (
  sku text PRIMARY KEY,
  qty integer NOT NULL,
  label text
);
