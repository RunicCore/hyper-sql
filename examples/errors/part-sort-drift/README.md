# Part sort drift

Error: src/query.sql: HSQL7027: /*sort :s …*/ must hold its first choice between the marks, so that the file still runs as plain SQL: write title

The fallback SQL between `/*sort*/` and `/*end*/` (`isbn`) doesn't match the first choice (`title`), so running the `.sql` file directly wouldn't match its default sort.

Fix: Put the first choice between the comments: `/*sort :s a = title | b = isbn*/ title /*end*/`.
