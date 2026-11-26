# Unclosed comment

Error: src/query.sql:1:1: HSQL2003: unclosed comment: add the closing */

A block comment opens with `/*` at line 1, column 1, and never closes, swallowing the entire file including the query.

Fix: Add a closing `*/` at the end of the comment.
