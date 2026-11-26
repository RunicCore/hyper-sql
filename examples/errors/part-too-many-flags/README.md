# Part too many flags

Error: src/query.sql:1:131: HSQL7030: flag d is one flag too many: a statement has at most 3 flags, one form for each combination, so split it into named statements

Because `hyper-sql pull` prepares every flag combination (2^N variants), a statement can have at most 3 flags—adding a fourth flag (`d`) exceeds the limit.

Fix: Split the query into multiple named statements instead.
