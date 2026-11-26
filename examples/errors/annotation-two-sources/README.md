# Annotation two sources

Error: schema.sql: HSQL3011: Code is imported from two files: import each type name from one file

Two `-- @type` annotations import the same type name `Code` from two different files (`./a.ts` and `./b.ts`), which can't coexist in one generated module.

Fix: Import `Code` from a single file, or give one of the types a distinct name.
