CREATE TABLE books (
  isbn TEXT PRIMARY KEY, -- @type Isbn from './src/ids.ts'
  title TEXT NOT NULL,
  binding TEXT NOT NULL, -- @type 'paperback' | 'hardcover'
  price_cents INTEGER NOT NULL,
  stock INTEGER NOT NULL
) STRICT;
