# Part mark value

Error: src/query.sql: HSQL7028: f is the name of /*on :f*/ or /*off :f*/, which has no value: take :f out of the SQL, or give the value its own name

`f` is declared as a boolean flag (`/*on :f*/`), which toggles SQL on or off and doesn't bind a SQL parameter value, yet `:f` is also used as a value in the query.

Fix: Remove `:f` from the SQL expression, or give the value parameter a separate name.
