# Annotation unknown tag

Error: src/query.sql: HSQL3001: unknown annotation @colm

Lines starting with `-- @` are parsed as hyper-sql annotations, and `@colm` isn't a recognized tag. Valid tags are `name`, `one`, `many`, `exec`, `write`, `param`, `col`, `import`, and `type`.

Fix: Fix the typo: `-- @col title: string`.
