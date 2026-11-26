# Pull not in schema

Error: src/query.sql:1:1: HSQL8006: pg_class is not in schema.sql: the lock holds the tables of schema.sql only, so add its CREATE TABLE there

The query reads from `pg_class`, which isn't defined in `schema.sql`. `sql.lock` only tracks tables and views declared in your schema file.

Fix: Add the table definition to `schema.sql`, or run system catalog queries directly on your raw database driver.
