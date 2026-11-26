---
layout: home
hero:
  name: hyper-sql
  text: Typed SQL for TypeScript
  tagline: Write real SQL in plain .sql files. Get database-verified types, instant tsc checks, and zero query-builder overhead—for SQLite and Postgres.
  actions:
    - theme: brand
      text: Quick start
      link: /guide/quick-start
    - theme: alt
      text: How it works
      link: /guide/
    - theme: alt
      text: Playground
      link: /playground/
      target: _self
features:
  - title: Plain .sql files, zero DSL tax
    details: Write real SQL—CTEs, RETURNING, MERGE, json_agg, views—and import .sql files directly as typed TypeScript modules.
  - title: Types straight from the database
    details: One pull command asks SQLite or Postgres to describe every query and writes a committed sql.lock—no hand-maintained schema mirror.
  - title: Offline builds & instant tsc
    details: Builds read only .sql files and sql.lock, emitting flat Params and Row interfaces instead of heavy query-builder type gymnastics.
  - title: Line-accurate SQL errors
    details: Invalid SQL, mismatched types, or missing annotations show up as TypeScript errors right at the exact line in your .sql file, with fixes.
  - title: Type-safe dynamic SQL
    details: Add optional WHERE filters, boolean flags with typed overloads, safe ORDER BY choices, and partial updates using SQL comments.
  - title: Fast runtime & real safety
    details: Pre-numbered SQL, cached SQLite prepared statements, array-mode decoding, per-cell validation, zero runtime dependencies, and native HyperTS support.
---

<section class="hs-home-section">
  <h2>How it works</h2>
  <p>Only <code>hyper-sql pull</code> talks to a database. Builds, CI, and your editor read only your <code>.sql</code> files and the committed <code>sql.lock</code>.</p>
  <figure class="hs-diagram" v-pre>
<!--@include: ./diagrams/pipeline.svg-->
  <figcaption>Pull once when your SQL or schema changes; build offline anywhere; run directly on your own database driver.</figcaption>
  </figure>
</section>

<section class="hs-home-section">
  <h2>From plain SQL to a typed module</h2>
  <p>Import a <code>.sql</code> file just like a <code>.ts</code> module. TypeScript's content mapper generates flat, concrete interfaces so <code>tsc</code> and IDE autocomplete stay fast even on large schemas.</p>
  <figure class="hs-diagram" v-pre>
<!--@include: ./diagrams/sql-to-ts.svg-->
  <figcaption>Every column, parameter, and nullability rule maps straight to plain TypeScript types—no complex generic query-builder inference.</figcaption>
  </figure>
</section>

<section class="hs-home-section">
  <h2>Why hyper-sql?</h2>
  <p>The ergonomics of typed database access without giving up real SQL or paying ORM and query-builder overhead.</p>
  <div class="hs-benefits-grid">
    <div class="hs-benefit">
      <h3>Real SQL, fewer round-trips</h3>
      <p>Use the full power of SQLite and Postgres—nested <code>json_agg</code> / <code>json_group_array</code> rows, bulk <code>unnest</code> inserts, <code>MERGE</code>, and CTEs—so you fetch or write graphs in one query instead of N+1 ORM calls.</p>
    </div>
    <div class="hs-benefit">
      <h3>Zero query-builder runtime tax</h3>
      <p>Static queries compile to constant pre-numbered SQL strings, dynamic variants are cached once, SQLite caches prepared statements, and rows decode from positional arrays straight into fixed-shape objects.</p>
    </div>
    <div class="hs-benefit">
      <h3>Fast <code>tsc</code> &amp; snappy autocomplete</h3>
      <p>Because types are resolved by the database and emitted as flat <code>Params</code> and <code>Row</code> interfaces, TypeScript doesn't grind through deeply nested conditional types on every keystroke.</p>
    </div>
    <div class="hs-benefit">
      <h3>Compile-time + runtime proof</h3>
      <p>Types aren't wishful casts: every cell is validated against <code>sql.lock</code> at runtime (catching unsafe integers beyond ±2⁵³, unexpected <code>NULL</code>s, and JSON drift), and Postgres transactions guard against common misuse.</p>
    </div>
    <div class="hs-benefit">
      <h3>Bring your own driver</h3>
      <p>Zero production dependencies and no bundled driver—pass your existing <code>node:sqlite</code>, <code>pg.Client</code>, or custom client. Runs on Node 24+, in the browser playground, and natively via HyperTS.</p>
    </div>
    <div class="hs-benefit">
      <h3>Deterministic, offline CI</h3>
      <p>Commit <code>sql.lock</code> alongside your queries. Build machines never need a running database, and <code>hyper-sql pull --check</code> fails CI if someone forgets to re-pull after editing SQL.</p>
    </div>
  </div>
</section>

<section class="hs-home-section">
  <h2>Built-in AI agent skill</h2>

Using Claude Code, Antigravity, or another coding agent? The package ships a ready-to-link [agent skill](/guide/agent-skill) with the full workflow, annotation and dynamic-SQL references, error catalog, and runnable examples.

</section>
