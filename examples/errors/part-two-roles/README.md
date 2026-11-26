# Part two roles

Error: src/query.sql: HSQL7029: p is the name of marks of two kinds (a value /*if :p*/, a flag /*on :p*/, a sort /*sort :p …*/): give each its own name

The same parameter name `p` is used for both a boolean flag (`/*on :p*/`) and a sort directive (`/*sort :p ...*/`), which conflict in type.

Fix: Give each directive its own parameter name.
