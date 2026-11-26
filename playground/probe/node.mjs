// The same probe under Node: a hint only, not the browser proof. Run: node playground/probe/node.mjs
import sqlite3InitModule from '@sqlite.org/sqlite-wasm'
import { probe } from './probe.mjs'
console.log(probe(await sqlite3InitModule()).join('\n'))
