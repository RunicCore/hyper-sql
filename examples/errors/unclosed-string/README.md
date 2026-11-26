# Unclosed string

Error: src/query.sql:1:39: HSQL2001: unclosed string: add the closing '

A single-quoted string opens at line 1, column 39, and never closes before the end of the file.

Fix: Add the closing quote: `WHERE title = 'Dune'`.
