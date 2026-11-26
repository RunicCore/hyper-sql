# Lock missing

Error: HSQL1001: sql.lock not found: run hyper-sql pull

This project has no `sql.lock` file yet. Because hyper-sql never connects to a database during builds, TypeScript needs `sql.lock` to know your query types.

Fix: Run `hyper-sql pull` in the project directory and commit `sql.lock`.
