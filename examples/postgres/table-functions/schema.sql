CREATE TABLE posts (
  id integer PRIMARY KEY,
  title text NOT NULL,
  tags text[] NOT NULL
);

CREATE TABLE comments (
  id integer PRIMARY KEY,
  post_id integer NOT NULL REFERENCES posts (id),
  body text NOT NULL,
  likes integer NOT NULL
);
