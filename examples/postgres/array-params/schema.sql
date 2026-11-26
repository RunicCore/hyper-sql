CREATE TABLE posts (
  id integer PRIMARY KEY,
  title text NOT NULL,
  tags text[] NOT NULL,
  posted timestamp NOT NULL
);

CREATE TABLE stock (
  item int8 PRIMARY KEY,
  qty int4 NOT NULL
);
