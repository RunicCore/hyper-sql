# Errors

This page documents every error code (`HSQL1001`–`HSQL9008`) that hyper-sql's mapper and `hyper-sql pull` can produce, what causes each one, and how to fix it.

Mapper errors appear in TypeScript as `Problem<"HSQLxxxx: ...">` diagnostics anchored to the exact line in your `.sql` file, and option errors are reported by TypeScript with the `HSQL` diagnostic source (`HSQL9001`–`HSQL9008`). Each entry below links to a runnable reproduction in the [playground](/guide/playground). In the message templates, placeholders like `x`, `p`, and `t` stand for your own column, parameter, or table names.

## Code ranges

| Range | Family | Covers |
|---|---|---|
| `HSQL1001`–`HSQL1003` | Lock | Missing, unreadable, or stale `sql.lock` |
| `HSQL2001`–`HSQL2003` | Lexer | Unclosed strings, quoted names, or block comments |
| `HSQL3001`–`HSQL3021` | Annotations | `-- @name`, `-- @one`/`@many`/`@exec`, `-- @write`, `-- @param`, `-- @col`, `-- @import`, `-- @type` |
| `HSQL4001`–`HSQL4007` | SQL shape | Statement outline, brackets, `WITH`, `FROM`, joins, `MERGE` |
| `HSQL5001`–`HSQL5005` | Typing | `NATURAL JOIN`, `USING`, ambiguous/duplicate columns, unresolvable `*` |
| `HSQL6001`–`HSQL6010` | Needs annotation | Columns or parameters whose types require `-- @col` or `-- @param` |
| `HSQL7001`–`HSQL7030` | Dynamic parts | `/*if*/`, `/*on*/`/`/*off*/`, `/*sort*/`, and `/*end*/` blocks |
| `HSQL8001`–`HSQL8010` | Pull | Schema, `STRICT`, database prepare errors, `DATABASE_URL`, Postgres parameter types |
| `HSQL9001`–`HSQL9008` | Options | `contentMappers` options in `tsconfig.json` |

<!--@include: ../.vitepress/generated/errors.md-->
