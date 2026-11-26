CREATE TABLE authors (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  profile TEXT NOT NULL -- @type AuthorProfile check isAuthorProfile from './src/profile.ts'
) STRICT;
