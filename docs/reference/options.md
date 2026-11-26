# Options

Configure hyper-sql inside the `options` object of its `contentMappers` entry in `tsconfig.json`:

```json
"contentMappers": [
  {
    "package": "@exprtlabs/hyper-sql",
    "extensions": [".sql"],
    "options": { "dialect": "postgres", "schema": "db/schema.sql" }
  }
]
```

Both `hyper-sql pull` and the [content mapper](/guide/#how-it-works) read this same configuration.

<!--@include: ../.vitepress/generated/options.md-->

See [Project-wide type options](/guide/types#project-wide-type-options) for details on what each `types` setting affects, and make sure your `tsconfig.json`'s `include` array covers your `.sql` files.
