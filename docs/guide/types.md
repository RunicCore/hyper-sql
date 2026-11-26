# Types

Every column and parameter in a query gets a TypeScript type—automatically from your database via `hyper-sql pull` (stored in the [lock file](./lock-file)), or customized with an annotation.

For example, SQLite has no native boolean type and stores booleans as `0` or `1`. Adding `-- @type boolean` to the column in `schema.sql` converts it automatically in every query:

```sql
CREATE TABLE books (
  in_print INTEGER NOT NULL -- @type boolean
) STRICT;
```

Without the annotation, `in_print` is typed as `number`. With it, `in_print` becomes `boolean` everywhere. See [integer-booleans](../playground/#preset=sqlite/integer-booleans){target="_self"}.

## Default type mapping

<!--@include: ../.vitepress/generated/type-map.md-->

Nullable columns map to `T | null`. Even a `NOT NULL` column can become nullable in a specific query—for example on the outer side of a `LEFT JOIN`. See [What hyper-sql infers](./query-files#what-hyper-sql-infers) for the full list of cases.

If a column uses a database type that isn't in this table (such as Postgres `geometry`), hyper-sql's [mapper](./#how-it-works) reports an error until you give it a `-- @type <type>` annotation in `schema.sql`.

## Project-wide type options

Use the `types` setting in your [project options](/reference/options) to change `int8` or `timestamp` mapping across your entire project. For a single column, use a [`-- @type` annotation](./query-files#annotations) instead.

<!--@include: ../.vitepress/generated/type-options.md-->

## Overriding a single column

<!--@include: ../.vitepress/generated/type-annotations.md-->

## Arrays

<!--@include: ../.vitepress/generated/type-arrays.md-->
