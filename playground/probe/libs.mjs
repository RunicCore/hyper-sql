// Library probe (T-88): do PGlite, TypeScript 6 and Monaco work from plain files? One module for the browser page and
// the Node script. Each probe takes the loaded library as a parameter and returns { lines, ok } to print.
const SCHEMA = 'CREATE TABLE authors (id int PRIMARY KEY, name text NOT NULL); CREATE TABLE books (id int PRIMARY KEY, title text NOT NULL, author int NOT NULL REFERENCES authors(id))'
const QUERY = 'SELECT b.title, a.name AS author, 1 AS one FROM books b JOIN authors a ON a.id = b.author'
// The columns of QUERY: [table, attnum]. The literal has no table, so the server sends table OID 0 and number 0.
const EXPECTED = [['books', 2], ['authors', 2], [null, 0]]

const enc = new TextEncoder()
const dec = new TextDecoder()

const concat = (...parts) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  let at = 0
  for (const p of parts) { out.set(p, at); at += p.length }
  return out
}
const cstring = (s) => concat(enc.encode(s), new Uint8Array([0]))
// A frontend message: the type byte, a 4-byte length that counts itself, the body.
const message = (type, body) => {
  const out = new Uint8Array(5 + body.length)
  out[0] = type.charCodeAt(0)
  new DataView(out.buffer).setInt32(1, 4 + body.length)
  out.set(body, 5)
  return out
}

// Parse (unnamed statement, no parameter types), Describe the statement, Sync. Returns the RowDescription columns.
async function describeColumns(db, sql) {
  const request = concat(
    message('P', concat(cstring(''), cstring(sql), new Uint8Array([0, 0]))),
    message('D', concat(enc.encode('S'), cstring(''))),
    message('S', new Uint8Array(0)),
  )
  const reply = await db.execProtocolRaw(request)
  const view = new DataView(reply.buffer, reply.byteOffset, reply.byteLength)
  const columns = []
  const errors = []
  for (let at = 0; at < reply.length;) {
    const type = String.fromCharCode(reply[at] ?? 0)
    const end = at + 1 + view.getInt32(at + 1)
    let i = at + 5
    if (type === 'T') {
      const count = view.getInt16(i)
      i += 2
      for (let k = 0; k < count; k++) {
        const nameEnd = reply.indexOf(0, i)
        const name = dec.decode(reply.subarray(i, nameEnd))
        i = nameEnd + 1
        // 4 bytes table OID, 2 bytes column number, 4 bytes type OID, 2 bytes size, 4 bytes modifier, 2 bytes format.
        columns.push({ name, tableOid: view.getInt32(i), attnum: view.getInt16(i + 4), typeOid: view.getInt32(i + 6) })
        i += 18
      }
    } else if (type === 'E') errors.push(dec.decode(reply.subarray(i, end)).replaceAll('\0', ' '))
    at = end
  }
  return { columns, errors }
}

export async function probePostgres(PGlite) {
  const db = new PGlite()
  try {
    const version = (await db.query('SELECT version() AS v')).rows[0]?.v
    const lines = [`PGlite.version: ${version}`]
    await db.exec(SCHEMA)
    const { columns, errors } = await describeColumns(db, QUERY)
    let ok = errors.length === 0 && columns.length === EXPECTED.length
    for (const e of errors) lines.push(`Describe error: ${e}`)
    for (const [i, c] of columns.entries()) {
      const [table, attnum] = EXPECTED[i] ?? [null, -1]
      const want = table === null ? 0 : (await db.query('SELECT $1::regclass::oid AS o', [table])).rows[0]?.o
      lines.push(`column ${i}: name=${c.name} tableOid=${c.tableOid} attnum=${c.attnum} typeOid=${c.typeOid}`)
      if (c.tableOid !== want || c.attnum !== attnum) { ok = false; lines.push(`  expected table=${table} (oid ${want}) attnum=${attnum}`) }
    }
    return { lines, ok, version: version?.split(' on ')[0] ?? 'unknown' }
  } finally { await db.close() }
}

// A language service over one in-memory file with one planted error: a string where a number is declared (TS2322).
export function probeTypeScript(ts, es5Lib) {
  const lines = [`ts.version: ${ts.version}`]
  const files = new Map([['/lib/lib.es5.d.ts', es5Lib], ['/main.ts', 'export const n: number = "text"\n']])
  const host = {
    getCompilationSettings: () => ({ strict: true, noEmit: true, lib: ['lib.es5.d.ts'], types: [] }),
    getScriptFileNames: () => ['/main.ts'],
    getScriptVersion: () => '1',
    getScriptSnapshot: (name) => { const text = files.get(name); return text === undefined ? undefined : ts.ScriptSnapshot.fromString(text) },
    getCurrentDirectory: () => '/',
    getDefaultLibFileName: () => '/lib/lib.es5.d.ts',
    fileExists: (name) => files.has(name),
    readFile: (name) => files.get(name),
  }
  const service = ts.createLanguageService(host)
  const found = [...service.getSyntacticDiagnostics('/main.ts'), ...service.getSemanticDiagnostics('/main.ts')]
  for (const d of found) lines.push(`diagnostic: TS${d.code} at ${d.start}: ${ts.flattenDiagnosticMessageText(d.messageText, '\n')}`)
  const ok = found.length === 1 && found[0]?.code === 2322
  service.dispose()
  return { lines, ok, version: ts.version }
}

// monaco is what the page found: a shown editor, or why there is none (Node has no DOM).
export async function probeLibs({ PGlite, ts, es5Lib, monaco }) {
  const pg = await probePostgres(PGlite)
  const type = probeTypeScript(ts, es5Lib)
  const lines = [...pg.lines, ...type.lines, monaco.kind === 'shown' ? `monaco.version: ${monaco.version}` : `monaco: ${monaco.reason}`]
  const monacoResult = monaco.kind === 'shown' ? monaco.version : 'no'
  lines.push(`PROBE RESULT: pglite=${pg.version} describe=${pg.ok ? 'yes' : 'no'} typescript=${type.version} typeError=${type.ok ? 'yes' : 'no'} monaco=${monacoResult}`)
  return lines
}
