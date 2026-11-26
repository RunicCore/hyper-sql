# Part sort duplicate

Error: src/query.sql: HSQL7024: /*sort :s …*/ has two choices named a: give each choice its own name

Two choices in the same `/*sort*/` directive share the name `a`, so callers couldn't distinguish between them.

Fix: Give every sort choice a unique name: `/*sort :s title = title | isbn = isbn*/`.
