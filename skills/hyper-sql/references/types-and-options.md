# Types and options

## Options

Configure these keys inside the `options` object of hyper-sql's `contentMappers` entry in `tsconfig.json`. Both `hyper-sql pull` and the mapper read the same object and reject unknown keys.

| Option | Meaning |
|---|---|
| `dialect` | `"sqlite"` or `"postgres"`. The only required option. |
| `schema` | Path to your schema DDL file. Defaults to `"db/schema.sql"`. |
| `lock` | Path to the lock file. Defaults to `"sql.lock"`. |
| `types` | `{ "int8": "bigint" \| "number", "timestamp": "string" \| "Date" }` (both keys optional). Applies to Postgres only; SQLite projects accept and ignore it (use `-- @type bigint` on individual SQLite `INTEGER` columns instead, and dates remain `string`). |
| `sqliteStrict` | Defaults to `true`, rejecting non-`STRICT` SQLite tables; set `false` to allow them. |
| `columnCase` | `"preserve"` (default) or `"camel"`. When `"camel"`, converts `snake_case` output column names into `camelCase` properties on generated `Row` types (reports a duplicate-column error on collisions). |

## Default type map

| Database type | TypeScript type |
|---|---|
| SQLite `INTEGER` | `number` (throws `SqlDecodeError` outside ±2⁵³ and suggests `-- @type bigint`) |
| SQLite `REAL`, `TEXT`, `BLOB` | `number`, `string`, `Uint8Array` |
| SQLite `ANY` | `number \| bigint \| string \| Uint8Array` |
| Postgres `int2`, `int4`, `float4`, `float8` | `number` |
| Postgres `int8` (and `count`) | `bigint` |
| Postgres `numeric` | `string` (exact decimal text) |
| Postgres `bool` | `boolean` |
| Postgres `text`, `varchar`, `uuid`, `interval`, `inet`, `cidr`, `macaddr`, `macaddr8`, `money`, `xml`, `tsvector`, `tsquery`, `bit`, `varbit`, `name`, `oid`, `char` | `string` (exact server text) |
| Postgres `void` (e.g. `pg_notify(...)`) | `null` |
| Postgres `json`, `jsonb` | `unknown` until narrowed by an annotation or JSON shape |
| Postgres `timestamp`, `timestamptz` | `string` (exact server text) |
| Postgres enum | String literal union of its enum labels from `sql.lock` |
| Postgres array | `(T \| null)[]` (Postgres doesn't guarantee non-null elements; narrow a column to `T[]` with `-- @col` to enforce non-null elements at runtime). Array parameters accept the same type. |

Columns whose database type isn't in this table (such as `geometry`) are rejected until you add `-- @type <type>` on the column.

Nullable columns map to `T | null`. Query-level nullability (outer joins, `ROLLUP`, aggregates without `GROUP BY`, etc.) is also added automatically; see [files](files.md).

## Options that change a type

- **`int8` as `number` (Postgres):** Set `"types": { "int8": "number" }` to map all `int8` columns and `count(*)` to `number`; values outside JavaScript's safe integer range (±2⁵³) throw at runtime ([int8 as number](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/int8-number/main.ts)). Keep the default `bigint` if your IDs or counts can exceed 2⁵³ ([int8 as bigint](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/int8-bigint/main.ts)).
- **`timestamp` as `Date` (Postgres):** Set `"types": { "timestamp": "Date" }` to decode and bind `timestamp` and `timestamptz` columns as UTC `Date` objects ([timestamp as Date](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/timestamp-date/main.ts)).
- **64-bit `bigint` on SQLite:** SQLite stores `INTEGER` values as 64-bit signed integers. Add `-- @type bigint` on a column in `schema.sql` to read and bind values beyond ±2⁵³ without precision loss ([bigint](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/bigint/main.ts)). Without it, `INTEGER` maps to `number` and throws on unsafe values.

## @type annotations in schema.sql

Add `-- @type T` (or `-- @type T from './file.ts'`) on the line where a column begins in `schema.sql` to type that column across every query. Annotations must be compatible with what the database type actually proves:

- The base type itself, a branded version of it, or a union of string/number literals (verified at runtime on every read): [SQLite annotations](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/annotations/main.ts), [Postgres annotations](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/annotations/main.ts).
- Postgres `int8` as `number`, or `timestamp`/`timestamptz` as `Date`.
- SQLite `INTEGER` as `boolean` (expects `0` or `1`; any other value throws): [integer booleans](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/integer-booleans/main.ts).
- SQLite `INTEGER` as `bigint`.
- JSON text (`TEXT` on SQLite, `json` or `jsonb` on Postgres) as any TypeScript type with a runtime type guard: `-- @type Settings check isSettings from './settings.ts'`: [SQLite JSON check](https://github.com/RunicCore/hyper-sql/blob/master/examples/sqlite/json-check/main.ts), [Postgres JSON check](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/json-check/main.ts).
- Postgres enums are typed automatically and need no annotation: [enums](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/enums/main.ts).

Incompatible annotations fail at compile time right on the annotation line. `-- @col` and `-- @param` overrides follow the same compatibility rules.

**SQLite `schema.sql` example:**

```sql
CREATE TABLE books (
  isbn TEXT PRIMARY KEY, -- @type Isbn from './src/ids.ts'
  title TEXT NOT NULL,
  binding TEXT NOT NULL, -- @type 'paperback' | 'hardcover'
  in_print INTEGER NOT NULL, -- @type boolean
  copies INTEGER NOT NULL, -- @type bigint
  profile TEXT NOT NULL -- @type AuthorProfile check isAuthorProfile from './src/profile.ts'
) STRICT;
```

```ts
// src/ids.ts & src/profile.ts
export type Isbn = string & { readonly brand: 'Isbn' }
export interface AuthorProfile { readonly website: string | null; readonly genres: readonly string[] }
export const isAuthorProfile = (v: unknown): v is AuthorProfile =>
  typeof v === 'object' && v !== null && 'website' in v && (v.website === null || typeof v.website === 'string') &&
  'genres' in v && Array.isArray(v.genres) && v.genres.every((g) => typeof g === 'string')
```

**Postgres `schema.sql` example:**

```sql
CREATE TABLE flights (
  number text PRIMARY KEY,
  status text NOT NULL, -- @type 'scheduled' | 'delayed' | 'cancelled'
  distance_km bigint NOT NULL, -- @type number
  departs timestamptz NOT NULL -- @type Date
);
```

## Arrays

Postgres array columns decode as `(T | null)[]`. If you know an array column never contains `NULL` elements, narrow it with `-- @col name: T[]`—any unexpected `NULL` element will then throw at runtime. See [arrays](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/arrays/main.ts).

Array parameters don't need annotations: assigning or comparing against a `text[]` column, or casting like `:ids::int8[]`, automatically types the parameter as `(T | null)[]` and binds it as a Postgres array literal. `null` elements bind as SQL `NULL`, while the literal string `"NULL"` stays quoted text. This works for numbers, strings, booleans, and enum labels. Arrays of JSON—or arrays of timestamps when `"timestamp": "Date"` is enabled—aren't supported directly; pass them as `:p::text[]` and cast in SQL. See [array parameters](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/array-params/main.ts).

To filter by a list of values, use `col = ANY(:list)`, which types `:list` as `T[]` matching the column. See [any-list](https://github.com/RunicCore/hyper-sql/blob/master/examples/postgres/any-list/main.ts).
