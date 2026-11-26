// Column-metadata probe (T-83): does this SQLite WASM build give sqlite3_column_table_name and sqlite3_column_origin_name?
// One function for the browser page and the Node script. It returns the lines to print and the verdict.
const QUERY = 'SELECT b.title, a.name AS author, 1 AS one FROM books b JOIN authors a ON a.id = b.author'
// The columns of QUERY that come from a table, and the one that does not.
const EXPECTED = [['books', 'title'], ['authors', 'name'], [null, null]]

export function probe(sqlite3) {
  const { capi } = sqlite3
  const lines = [`sqlite3.version: ${JSON.stringify(sqlite3.version)}`]
  const present = typeof capi.sqlite3_column_table_name === 'function' && typeof capi.sqlite3_column_origin_name === 'function'
  lines.push(`capi.sqlite3_column_table_name: ${typeof capi.sqlite3_column_table_name}`, `capi.sqlite3_column_origin_name: ${typeof capi.sqlite3_column_origin_name}`)
  let metadata = false
  if (present) {
    const db = new sqlite3.oo1.DB(':memory:', 'c')
    try {
      db.exec('CREATE TABLE authors (id INTEGER PRIMARY KEY, name TEXT NOT NULL) STRICT; CREATE TABLE books (id INTEGER PRIMARY KEY, title TEXT NOT NULL, author INTEGER NOT NULL REFERENCES authors(id)) STRICT')
      const stmt = db.prepare(QUERY)
      try {
        metadata = true
        for (let i = 0; i < stmt.columnCount; i++) {
          const got = [capi.sqlite3_column_table_name(stmt, i), capi.sqlite3_column_origin_name(stmt, i)]
          const want = EXPECTED[i] ?? [null, null]
          lines.push(`column ${i}: name=${stmt.getColumnName(i)} table=${got[0]} origin=${got[1]}`)
          if (got[0] !== want[0] || got[1] !== want[1]) { metadata = false; lines.push(`  expected table=${want[0]} origin=${want[1]}`) }
        }
      } finally { stmt.finalize() }
    } finally { db.close() }
  } else lines.push('the metadata functions are missing: SQLITE_ENABLE_COLUMN_METADATA is off in this build')
  lines.push(`PROBE RESULT: metadata=${metadata ? 'yes' : 'no'} version=${sqlite3.version.libVersion}`)
  return lines
}
