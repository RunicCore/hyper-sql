# Annotation second declare

Error: src/query.sql: HSQL3005: second annotation for column title

The column `title` has two `-- @col` annotations, but each column can only be declared once.

Fix: Keep a single `-- @col title: string` annotation.
