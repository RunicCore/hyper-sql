#!/usr/bin/env node
// Node entry of the pull: `hyper-sql pull [--check] [-p tsconfig.json]`. It runs the built pull (dist/, from `npm run
// build`) on the Node Host and prints what it gives. It is a file of the tools outside the HyperTS strict build.
import { run } from '../dist/src/pull/cli.js'
import { nodeHost } from './host.js'

const result = await run(nodeHost, process.argv.slice(2), process.cwd().split('\\').join('/'))
for (const line of result.out) console.log(line)
for (const line of result.err) console.error(line)
process.exitCode = result.code
