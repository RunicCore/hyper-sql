CREATE TABLE users (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  bio TEXT,
  active INTEGER NOT NULL
) STRICT;
CREATE TABLE posts (id INTEGER PRIMARY KEY, author_id INTEGER NOT NULL, at TEXT NOT NULL) STRICT;
CREATE TABLE prefs (
  id INTEGER PRIMARY KEY,
  body TEXT NOT NULL -- @type Settings check isSettings from '../src/settings.ts'
) STRICT;
CREATE TABLE tickets (id INTEGER PRIMARY KEY, status TEXT NOT NULL, priority INTEGER NOT NULL) STRICT;
