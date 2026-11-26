# Unclosed quoted name

Error: src/query.sql:1:8: HSQL2002: unclosed quoted name: add the closing ]

A bracket-quoted identifier opens with `[` at line 1, column 8, without a matching `]`, causing the rest of the file to be parsed as part of that name.

Fix: Close the identifier: `SELECT [title] FROM books`.
