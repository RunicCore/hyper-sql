# hyper-sql: contributor and agent rules

`@exprtlabs/hyper-sql` is a public TypeScript package.

## Rules

- Zero `@hyperts/*` imports and zero production dependencies.
- Keep package code outside `bin/` free of `node:*` imports: take all I/O through `src/host.ts` so the package runs on Node 24+ and compiles under HyperTS strict mode.

## Commands

- `npm run build` — compile TypeScript (`tsc -p tsconfig.json`).
- `npm test` — build and run the test suite.
- `npm run examples` — build and verify all example projects against their `expected.txt`.
- `npm run site` — build the VitePress docs site and browser playground into `dist/site`.
