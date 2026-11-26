# Annotation export name

Error: src/query.sql: HSQL3016: default cannot be an export name (it is a TypeScript reserved word, a name that the module imports, a name that starts with sql_, or its type names belong to another statement): write -- @name x with another name

Statement names become exported TypeScript functions, and `default` is a reserved keyword in TypeScript.

Fix: Choose a valid identifier with `-- @name`, such as `-- @name defaultTitles`.
