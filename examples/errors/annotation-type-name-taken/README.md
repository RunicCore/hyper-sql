# Annotation type name taken

Error: schema.sql: HSQL3010: Authors is already a name in schema.sql.ts (a table interface or a check type): give the type another name

The `-- @type` annotation imports a type named `Authors`, which collides with the table interface `Authors` generated for the `authors` table in `schema.sql.ts`.

Fix: Rename the imported type (for example `AuthorId`) to avoid the collision.
