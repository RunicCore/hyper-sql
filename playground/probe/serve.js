// Static server for the probe pages (T-83, T-88). Run: node playground/probe/serve.js, then open
// http://127.0.0.1:5178/ (SQLite WASM) or http://127.0.0.1:5178/libs.html (PGlite, TypeScript 6, Monaco).
// The pages use main-thread, in-memory builds, so they need no COOP/COEP headers.
import { createServer } from 'node:http'
import { readFile } from 'node:fs/promises'
import { dirname, join, normalize } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const modules = join(here, '../../node_modules')
const roots = [
  ['/sqlite-wasm/', join(modules, '@sqlite.org/sqlite-wasm/dist')],
  ['/pglite/', join(modules, '@electric-sql/pglite/dist')],
  ['/ts6/', join(modules, 'typescript6/lib')],
  ['/monaco/', join(modules, 'monaco-editor')],
  ['/', here],
]
const types = { '.html': 'text/html', '.mjs': 'text/javascript', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.wasm': 'application/wasm' }

createServer(async (req, res) => {
  const path = new URL(req.url ?? '/', 'http://127.0.0.1').pathname
  const [prefix, dir] = roots.find(([p]) => path.startsWith(p)) ?? roots[1]
  const rel = normalize(path === '/' ? 'index.html' : path.slice(prefix.length))
  if (rel.startsWith('..')) { res.writeHead(403).end(); return }
  try {
    const body = await readFile(join(dir, rel))
    res.writeHead(200, { 'content-type': types[rel.slice(rel.lastIndexOf('.'))] ?? 'application/octet-stream' }).end(body)
  } catch { res.writeHead(404).end('not found') }
}).listen(5178, '127.0.0.1', () => console.log('probe: http://127.0.0.1:5178/ and http://127.0.0.1:5178/libs.html'))
