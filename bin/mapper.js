#!/usr/bin/env node
// Node entry of the content mapper. It runs the built mapper loop (dist/, from `npm run build`) on the Node Host, because
// Node does not strip types under node_modules. It is a file of the mapper outside the HyperTS strict build.
import { readFileSync } from 'node:fs'
import { Mapper } from '../dist/src/mapper/protocol.js'
import { nodeHost } from './host.js'

const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version

const mapper = new Mapper(nodeHost, version)
process.stdin.on('data', (chunk) => mapper.feed(chunk))
