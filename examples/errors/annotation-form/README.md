# Annotation form

Error: src/query.sql: HSQL3002: malformed annotation: write -- @one

The `-- @one` annotation doesn't take any arguments, so trailing text on the same line is rejected.

Fix: Put `-- @one` on its own line with nothing after it.
