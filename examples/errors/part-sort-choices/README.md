# Part sort choices

Error: src/query.sql: HSQL7025: s is the name of two sorts with different choices: give each its own name, or write the same choices

Two `/*sort :s ...*/` directives reuse the same parameter name `s` with different choice lists, but a parameter can only have one union type.

Fix: Give each sort directive its own parameter name, or use identical choice lists in both.
