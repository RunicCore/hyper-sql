# Lock unreadable

Error: HSQL1002: sql.lock is not a lock file (the file is not an object): run hyper-sql pull

`sql.lock` exists, but its contents (`[]`) aren't a valid lock object—usually the result of a manual edit or a bad merge conflict.

Fix: Run `hyper-sql pull` to regenerate `sql.lock` cleanly.
