CREATE TABLE flights (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  number text NOT NULL,
  price numeric(8, 2) NOT NULL,
  departs date NOT NULL
);
