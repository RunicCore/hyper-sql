// The library probe under Node: a hint only, not the browser proof. Run: node playground/probe/libs-node.mjs
// Monaco needs a DOM, so under Node its line says so and its result is "no".
import { PGlite } from '@electric-sql/pglite'
import ts from 'typescript6'
import { readFile } from 'node:fs/promises'
import { probeLibs } from './libs.mjs'

const es5Lib = await readFile(new URL('../../node_modules/typescript6/lib/lib.es5.d.ts', import.meta.url), 'utf8')
console.log((await probeLibs({ PGlite, ts, es5Lib, monaco: { kind: 'absent', reason: 'not run under Node (needs a DOM)' } })).join('\n'))
