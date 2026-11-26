# Pull param conflict

Error: src/query.sql:1:1: HSQL8005: parameter :key is text in one form and int4 in another: give it one type, for example with a cast

Across two variants of this dynamic query, `:key` is inferred as an integer in one branch and text in the other, but a parameter must have a single consistent type.

Fix: Ensure `:key` compares against the same type in every variant, or split it into two parameters (such as `:key` and `:code`).
