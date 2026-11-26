# Part select

Error: src/query.sql: HSQL7005: /*if :n*/ is around a select item: use a flag, /*on :f*/ … /*end*/, or write two named statements

An `/*if :p*/` block can't wrap a `SELECT` item, because omitting it would change the returned row shape without typed overloads.

Fix: Use a boolean flag (`/*on :bumped*/, price_cents AS bumped /*end*/`) to generate typed overloads, or split into two named queries.
