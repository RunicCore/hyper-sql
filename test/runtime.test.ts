// The run-time test table (#runtime): the reads, the conversions and the adapter that a
// generated query function calls. Pure: no node:* import, so it builds under HyperTS strict. A row that needs a real
// SQLite takes `open`, which only the Node runner (test/run.js) can give.
import { sha256Hex } from '../src/digest.ts'
import { encodeFrame, readFrames } from '../src/mapper/protocol.ts'
import { query as pgWireQuery, readMessages, startupMessage } from '../src/pull/pg/frames.ts'
import { blob, blobOrNull, int, intOrNull, label, labelOrNull, real, realOrNull, scalar, text, textOrNull } from '../src/runtime/decode.ts'
import { SqlDecodeError } from '../src/runtime/decode.ts'
import { SqlParamError, bigint, bigintOrNull, int64, bindArray, bindArrayOrNull, pgCells, pgCellsOrNull, bindList, bindListOrNull, onFilter, bindBool, bindBoolOrNull, bindDate, bindDateOrNull, bindInt8, bindJson, bindJsonAny, bool, boolOrNull, date, dateOrNull, int8, int8OrNull, json, jsonAny, jsonAnyOrNull, jsonOrNull } from '../src/runtime/convert.ts'
import { defineForms } from '../src/runtime/forms.ts'
import type { Piece } from '../src/runtime/render.ts'
import { SqlTransactionError, postgres } from '../src/runtime/postgres.ts'
import { sqlite } from '../src/runtime/sqlite.ts'
import { unchecked } from '../src/runtime/unchecked.ts'
import type { PgClient, PgDb, PgQuery, PgResult, Query, SqlOutput, SqliteColumn, SqliteHandle, SqliteStatement } from '../src/runtime/types.ts'
import type { SqliteDatabase } from '../src/host.ts'
import { fakeSha256 } from './fake-sha.ts'

export interface Row {
  readonly name: string
  readonly check: () => string | undefined
}

const Q: Query = { name: 'src/q.sql', text: 'SELECT 1', writes: false }
const EMPTY_RUN = (): { changes: number | bigint; lastInsertRowid: number | bigint } => ({ changes: 0, lastInsertRowid: 0 })

function strings(list: readonly unknown[]): string[] {
  const out: string[] = []
  for (const x of list) out.push(String(x))
  return out
}

function same(what: string, got: unknown, want: unknown): string | undefined {
  const [g, w] = [JSON.stringify(got), JSON.stringify(want)]
  return g === w ? undefined : what + ': got ' + String(g) + ', want ' + w
}

// What `f` threw: the message of a SqlDecodeError or SqlParamError, 'other error', or 'no error'.
function thrown(f: () => unknown): string {
  try {
    f()
    return 'no error'
  } catch (e) {
    return e instanceof SqlDecodeError || e instanceof SqlParamError ? e.message : 'other error'
  }
}

interface Settings { readonly theme: string }
function isSettings(v: unknown): v is Settings {
  return typeof v === 'object' && v !== null && 'theme' in v && typeof v.theme === 'string'
}

// The row type and the decoders of the unchecked rows: one that reads (id, name), one whose typed read refuses, one that throws its own error.
interface Named { readonly id: number; readonly name: string }
function readNamed(cells: readonly SqlOutput[], q: Query): Named {
  return { id: int(cells[0], q, 'id'), name: text(cells[1], q, 'name') }
}
function readIdAsText(cells: readonly SqlOutput[], q: Query): string {
  return text(cells[0], q, 'id')
}
function readNothing(_cells: readonly SqlOutput[], _q: Query): Named {
  throw new Error('no reading')
}
const UNCHECKED_TEXT = 'SELECT id, name FROM t WHERE id >= ?1 ORDER BY id'

// A row that needs a SQLite database: `open` gives one in memory.
export interface SqliteRow {
  readonly name: string
  readonly check: (open: () => SqliteDatabase) => string | undefined
}

export const rows: readonly Row[] = [
  {
    name: 'a read of a union of literals returns the literal that the value is, for numbers as for text, and any other value throws SqlDecodeError',
    check: () => same('read', [label(2, Q, 'n', [0, 1, 2]), label('b', Q, 'n', ['a', 'b']), labelOrNull(null, Q, 'n', [0, 1, 2])], [2, 'b', null]) ??
      same('thrown', [thrown(() => label(7, Q, 'n', [0, 1, 2])), thrown(() => label('1', Q, 'n', [0, 1, 2])), thrown(() => label(1, Q, 'n', ['a', 'b']))], [
        'src/q.sql: column n: expected one of 0, 1, 2, got a number',
        'src/q.sql: column n: expected one of 0, 1, 2, got text',
        'src/q.sql: column n: expected one of a, b, got a number',
      ]),
  },
  {
    name: 'a read narrows the value it tests, and any other value throws SqlDecodeError that names the query and the column',
    check: () => {
      const bytes = new Uint8Array([1, 2])
      const big = 9007199254740993n
      return same('narrowed', strings([int(7, Q, 'n'), real(2.5, Q, 'n'), text('x', Q, 'n'), blob(bytes, Q, 'n').length, scalar(big, Q, 'n'), intOrNull(null, Q, 'n'), textOrNull('x', Q, 'n'), blobOrNull(null, Q, 'n')]), ['7', '2.5', 'x', '2', '9007199254740993', 'null', 'x', 'null']) ??
        same('int', [thrown(() => int(null, Q, 'n')), thrown(() => int('x', Q, 'n')), thrown(() => int(7, Q, 'n')), thrown(() => int(2.5, Q, 'n')), thrown(() => int(big, Q, 'n')), thrown(() => int(bytes, Q, 'n'))], [
          'src/q.sql: column n: expected an integer in the safe range, got NULL',
          'src/q.sql: column n: expected an integer in the safe range, got text',
          'no error',
          'src/q.sql: column n: expected an integer in the safe range, got a number',
          'src/q.sql: column n: expected an integer in the safe range, got a bigint',
          'src/q.sql: column n: expected an integer in the safe range, got a BLOB',
        ]) ??
        same('wrong type', [thrown(() => real(null, Q, 'n')), thrown(() => text(null, Q, 'n')), thrown(() => blob(null, Q, 'n')), thrown(() => scalar(null, Q, 'n')), thrown(() => textOrNull(7, Q, 'n')), thrown(() => intOrNull('x', Q, 'n'))], [
          'src/q.sql: column n: expected a number, got NULL',
          'src/q.sql: column n: expected text, got NULL',
          'src/q.sql: column n: expected a BLOB, got NULL',
          'src/q.sql: column n: expected a value, got NULL',
          'src/q.sql: column n: expected text, got a number',
          'src/q.sql: column n: expected an integer in the safe range, got text',
        ])
    },
  },
  {
    name: 'a Postgres array reads from the literal text of one dimension: an unquoted NULL is null and a quoted "NULL" is the text, quotes and backslashes unescape, {} is empty, each element is read in the cell of its type, and the literal of bindArray reads back as it was; a second dimension, a bound, a bad quote or a stray comma throws the decode error',
    check: () => {
      const items = (v: string): (string | null)[] => pgCells(v, Q, 'a', 'text').map((c) => textOrNull(c, Q, 'a'))
      const sent = ['a b', 'q"x', 'b\\s', 'NULL', '', 'a,b', '{x}', 'nu\\"ll', null]
      const wrong = ['{{1,2},{3}}', '[0:1]={a,b}', '{a', 'a}', '{"a}', '{"a\\"}', '{a,}', '{,a}', '{a,,b}', '{"a"b}', 'x{a}', '{a"b}', '{a\\b}', '']
      const texts: (string | null)[][] = [items('{a,NULL,"b,c","x\\"y"}'), items('{}'), items('{"NULL",NULL}'), items('{"b\\\\s","c d",""}')]
      const want: (string | null)[][] = [['a', null, 'b,c', 'x"y'], [], ['NULL', null], ['b\\s', 'c d', '']]
      return same('texts', texts, want) ??
        same('sent', items(bindArray(sent, Q, 'a')), sent) ??
        same('numbers', pgCells('{1,NULL,-2.5}', Q, 'n', 'number').map((c) => realOrNull(c, Q, 'n')), [1, null, -2.5]) ??
        same('booleans', pgCells('{t,f,NULL}', Q, 'b', 'bool').map((c) => boolOrNull(c, Q, 'b')), [true, false, null]) ??
        same('null', pgCellsOrNull(null, Q, 'a', 'text'), null) ??
        same('errors', [...wrong.map((v) => thrown(() => items(v))), thrown(() => pgCells(5, Q, 'a', 'text')), thrown(() => pgCells('{1,NULL}', Q, 'n', 'number').map((c) => int(c, Q, 'n')))], [
          ...wrong.map(() => 'src/q.sql: column a: expected a Postgres array of one dimension, got text'),
          'src/q.sql: column a: expected a Postgres array of one dimension, got a number',
          'src/q.sql: column n: expected an integer in the safe range, got NULL',
        ])
    },
  },
  {
    name: 'each conversion has a read that proves the declared type and a bind that refuses a value the database would take wrongly: int8 as number (the server\'s text, in the safe range) or as bigint, timestamp as Date (UTC), 0 or 1 as boolean, JSON with its check function or with none',
    check: () => {
      const stamp = (v: Date | null): string => (v === null ? 'null' : v.toISOString())
      const bad = new Date(NaN)
      return same('reads', strings([
        int8('5', Q, 'n'), int8('-9007199254740991', Q, 'n'), int8OrNull(null, Q, 'n'), bigint('9007199254740993', Q, 'n'), bigintOrNull(null, Q, 'n'),
        bool(0, Q, 'b'), bool(1, Q, 'b'), boolOrNull(null, Q, 'b'),
        stamp(date('2026-01-02 03:04:05', Q, 't')), stamp(date('2026-01-02T03:04:05.678912+02', Q, 't')), stamp(date('2026-01-02 03:04:05-0530', Q, 't')), stamp(dateOrNull(null, Q, 't')),
        json('{"theme":"dark"}', Q, 's', isSettings).theme, jsonOrNull(null, Q, 's', isSettings), JSON.stringify(jsonAny('{"a":[1]}', Q, 's')), String(jsonAnyOrNull(null, Q, 's')), bindJsonAny({ a: 1 }, Q, 's'),
      ]), ['5', '-9007199254740991', 'null', '9007199254740993', 'null', 'false', 'true', 'null', '2026-01-02T03:04:05.000Z', '2026-01-02T01:04:05.678Z', '2026-01-02T08:34:05.000Z', 'null', 'dark', 'null', '{"a":[1]}', 'null', '{"a":1}']) ??
        same('read errors', [
          thrown(() => int8('9007199254740993', Q, 'n')), thrown(() => int8(5, Q, 'n')), thrown(() => int8('1.5', Q, 'n')), thrown(() => bigint('1.5', Q, 'n')),
          thrown(() => bool(2, Q, 'b')), thrown(() => bool('1', Q, 'b')),
          thrown(() => date('yesterday', Q, 't')), thrown(() => date('2026-13-45 00:00:00', Q, 't')), thrown(() => date(5, Q, 't')),
          thrown(() => json('{"theme":1}', Q, 's', isSettings)), thrown(() => json('{', Q, 's', isSettings)), thrown(() => json(null, Q, 's', isSettings)),
        ], [
          'src/q.sql: column n: expected an integer in the safe range, got text',
          'src/q.sql: column n: expected an integer in the safe range, got a number',
          'src/q.sql: column n: expected an integer in the safe range, got text',
          'src/q.sql: column n: expected an integer, got text',
          'src/q.sql: column b: expected 0 or 1, got a number',
          'src/q.sql: column b: expected 0 or 1, got text',
          'src/q.sql: column t: expected a timestamp, got text',
          'src/q.sql: column t: expected a timestamp, got text',
          'src/q.sql: column t: expected a timestamp, got a number',
          'src/q.sql: column s: expected JSON that the check function accepts, got text',
          'src/q.sql: column s: expected JSON text, got text',
          'src/q.sql: column s: expected JSON text, got NULL',
        ]) ??
        same('binds', strings([bindBool(true, Q, 'b'), bindBool(false, Q, 'b'), bindBoolOrNull(null, Q, 'b'), bindInt8(7, Q, 'n'), bindDate(new Date(Date.UTC(2026, 0, 2, 3, 4, 5)), Q, 't'), bindDateOrNull(null, Q, 't'), bindJson({ theme: 'dark' }, Q, 's', isSettings)]), ['1', '0', 'null', '7', '2026-01-02T03:04:05.000Z', 'null', '{"theme":"dark"}']) ??
        same('bind errors', [thrown(() => bindInt8(2 ** 53, Q, 'n')), thrown(() => bindInt8(0.5, Q, 'n')), thrown(() => bindDate(bad, Q, 't')), thrown(() => bindJson<unknown>(7, Q, 's', isSettings))], [
          'src/q.sql: parameter n: expected an integer in the safe range',
          'src/q.sql: parameter n: expected an integer in the safe range',
          'src/q.sql: parameter t: expected a valid Date',
          'src/q.sql: parameter s: expected JSON that the check function accepts',
        ])
    },
  },
  {
    name: 'a form is picked by a bit for each part and the sort choice: its text numbers the parameters densely, a form is made once, a sort choice that is not listed and a null in a filter throw SqlParamError, and a list binds as JSON text',
    check: () => {
      const pieces: readonly Piece[] = [
        { kind: 'sql', text: 'SELECT id FROM t WHERE a = ' },
        { kind: 'param', name: 'a' },
        { kind: 'if', name: 'b', pieces: [{ kind: 'sql', text: ' AND b = ' }, { kind: 'param', name: 'b' }] },
        { kind: 'flag', name: 'f', polarity: 'on', pieces: [{ kind: 'sql', text: ' AND c = ' }, { kind: 'param', name: 'c' }] },
        { kind: 'sql', text: ' ORDER BY' },
        { kind: 'sort', name: 'o', choices: [{ name: 'x', text: 'id' }, { name: 'y', text: 'name' }] },
      ]
      const forms = defineForms('q', 'sqlite', pieces)
      const twoSorts = defineForms('q', 'sqlite', [
        { kind: 'sql', text: 'SELECT 1 ORDER BY' },
        { kind: 'sort', name: 'a', choices: [{ name: 'x', text: 'id' }, { name: 'y', text: 'name' }] },
        { kind: 'sql', text: ',' },
        { kind: 'sort', name: 'b', choices: [{ name: 'x', text: 'at' }, { name: 'y', text: 'bio' }] },
      ])
      const off = forms.form([false, false], [undefined])
      const on = forms.form([true, true], ['y'])
      return same('text', [off.query.text, off.params, on.query.text, on.params], [
        'SELECT id FROM t WHERE a = ?1 ORDER BY id', ['a'],
        'SELECT id FROM t WHERE a = ?1 AND b = ?2 AND c = ?3 ORDER BY name', ['a', 'b', 'c'],
      ]) ??
        same('once', [forms.form([false, false], [undefined]) === off, forms.form([true, true], ['y']) === on], [true, true]) ??
        same('errors', [thrown(() => forms.form([false, false], ['z'])), thrown(() => onFilter(null, Q, 'b')), thrown(() => onFilter(undefined, Q, 'b'))], [
          'q: parameter o: expected one of x, y',
          'src/q.sql: parameter b: expected a value, or undefined to leave the filter off',
          'src/q.sql: parameter b: expected a value, or undefined to leave the filter off',
        ]) ??
        same('list', [bindList([1, 2], Q, 'ids'), bindListOrNull(null, Q, 'ids')], ['[1,2]', null]) ??
        same('array', [bindArray([1, 2], Q, 'ids'), bindArray([], Q, 'ids'), bindArray(['a b', 'q"x', 'b\\s', 'NULL'], Q, 'ids'), bindArray([9007199254740993n, true], Q, 'ids'), bindArray([null, 'NULL', 2, null], Q, 'ids'), bindArrayOrNull(null, Q, 'ids')], ['{1,2}', '{}', '{"a b","q\\"x","b\\\\s","NULL"}', '{9007199254740993,true}', '{NULL,"NULL",2,NULL}', null]) ??
        same('two sorts', [twoSorts.form([], ['y', undefined]).query.text, twoSorts.form([], [undefined, 'y']).query.text], ['SELECT 1 ORDER BY name, at', 'SELECT 1 ORDER BY id, bio'])
    },
  },

  {
    name: 'cached TextEncoder/TextDecoder round-trip UTF-8 payloads in protocol frames, PG wire frames, and sha256Hex',
    check: () => {
      const payload = { ok: true, text: 'xin chào 🚀 café' }
      const framed = encodeFrame(JSON.stringify(payload))
      const decoded = readFrames(framed)
      const wireQ = pgWireQuery("SELECT 'xin chào 🚀'")
      const startup = startupMessage({ user: 'alice', database: 'app', applicationName: 'hsql-🚀' })
      const utf8Bytes = new TextEncoder().encode('café 🚀')
      const dr = new Uint8Array(11 + utf8Bytes.length)
      const drLen = 10 + utf8Bytes.length
      dr[0] = 68
      dr[1] = (drLen >> 24) & 255; dr[2] = (drLen >> 16) & 255; dr[3] = (drLen >> 8) & 255; dr[4] = drLen & 255
      dr[5] = 0; dr[6] = 1
      dr[7] = 0; dr[8] = 0; dr[9] = 0; dr[10] = utf8Bytes.length
      dr.set(utf8Bytes, 11)
      const msgs = readMessages(dr).messages
      const h = sha256Hex({ sha256: fakeSha256 }, 'hello')
      return same('protocol', [decoded.bodies, decoded.rest.length], [[payload], 0]) ??
        same('wire', [wireQ[0], startup[3] !== undefined && startup.length > 20, msgs], [81, true, [{ kind: 'dataRow', values: ['café 🚀'] }]]) ??
        same('digest', h.length, 64)
    },
  },
  {
    name: 'sqlite(db) bounds its prepared statement cache to 512 LRU entries and finalizes evicted statements',
    check: () => {
      let prepared = 0
      const disposed: string[] = []
      const handle: SqliteHandle = {
        prepare: (sql): SqliteStatement => {
          const n = ++prepared
          if (n === 1) {
            return {
              columns: (): SqliteColumn[] => [],
              all: (): ({ [name: string]: SqlOutput } | SqlOutput[])[] => [],
              run: EMPTY_RUN,
              setReadBigInts: () => {},
              setReturnArrays: () => {},
              [Symbol.dispose]: () => { disposed.push(sql) },
            }
          }
          return {
            columns: (): SqliteColumn[] => [],
            all: (): ({ [name: string]: SqlOutput } | SqlOutput[])[] => [],
            run: EMPTY_RUN,
            setReadBigInts: () => {},
            setReturnArrays: () => {},
            dispose: () => { disposed.push(sql) },
          }
        },
      }
      const adapter = sqlite(handle)
      for (let i = 0; i < 513; i++) {
        adapter.all({ name: 'q' + String(i), text: 'SELECT ' + String(i), writes: false }, [])
      }
      const afterFill = [prepared, disposed.length, disposed[0]]
      adapter.all({ name: 'q1', text: 'SELECT 1', writes: false }, [])
      const afterHit = [prepared, disposed.length]
      adapter.all({ name: 'q0', text: 'SELECT 0', writes: false }, [])
      const afterEvict = [prepared, disposed.length, disposed[1]]
      adapter.all({ name: 'q1', text: 'SELECT 1', writes: false }, [])
      return same('fill', afterFill, [513, 1, 'SELECT 0']) ??
        same('hit promotes MRU', afterHit, [513, 1]) ??
        same('re-prepare evicts next LRU', afterEvict, [514, 2, 'SELECT 2']) ??
        same('promoted stays cached', prepared, 514)
    },
  },
]

export const sqliteRows: readonly SqliteRow[] = [
  {
    name: 'sqlite(db) takes any DatabaseSync-shaped object, prepares each text once, reads rows as arrays, and @one throws on a second row',
    check: (open) => {
      const db = open()
      db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO t VALUES (1, \'ann\'), (2, \'bob\')')
      let prepared = 0
      const handle: SqliteHandle = { prepare: (sql) => { prepared++; return db.prepare(sql) } }
      const adapter = sqlite(handle)
      const all: Query = { name: 'all', text: 'SELECT id, name FROM t WHERE id >= ?1 ORDER BY id', writes: false }
      const run: Query = { name: 'run', text: 'UPDATE t SET name = ?2 WHERE id = ?1', writes: true }
      const first = adapter.all(all, [1])
      const second = adapter.all(all, [2])
      const done = adapter.run(run, [1, 'amy'])
      adapter.run(run, [2, 'bo'])
      const one = adapter.one(all, [2])
      const none = adapter.one(all, [3])
      const many = thrown(() => adapter.one(all, [1]))
      db.close()
      const shown = (rows: readonly (readonly SqlOutput[])[]): string[][] => rows.map((r) => strings(r)) // an INTEGER is a bigint cell (setReadBigInts): JSON cannot write one
      return same('rows', [shown(first), shown(second), strings(one ?? []), none === undefined], [[['1', 'ann'], ['2', 'bob']], [['2', 'bob']], ['2', 'bo'], true]) ??
        same('run', [done.changes, prepared], [1, 2]) ??
        same('one', many, 'all: a statement annotated @one gave a second row')
    },
  },
  {
    name: 'an INTEGER column that holds 2^53 + 1 is bound and read exactly through the adapter by the int64 read, and a normal INTEGER of the same row by int as a number (the bug: an annotation @type bigint was refused)',
    check: (open) => {
      const db = open()
      db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, n INTEGER NOT NULL) STRICT')
      const adapter = sqlite({ prepare: (sql) => db.prepare(sql) })
      const q: Query = { name: 'src/q.sql', text: 'SELECT n, id FROM t WHERE n = ?1', writes: false }
      const added = adapter.run({ name: 'add', text: 'INSERT INTO t (n) VALUES (?1)', writes: true }, [9007199254740993n])
      const [cells] = adapter.all(q, [9007199254740993n])
      db.close()
      return same('read', [String(int64(cells?.[0], q, 'n')), String(int(cells?.[1], q, 'id'))], ['9007199254740993', '1']) ??
        same('run', [typeof added.lastInsertRowid, added.changes], ['number', 1])
    },
  },
  {
    name: 'the SQLite bigint read takes a bigint cell only: text and a REAL throw SqlDecodeError, as the number reads do',
    check: () => same('int64', [thrown(() => int64('12', Q, 'n')), thrown(() => int64(3, Q, 'n')), thrown(() => int64(null, Q, 'n'))], [
      'src/q.sql: column n: expected an integer, got text',
      'src/q.sql: column n: expected an integer, got a number',
      'src/q.sql: column n: expected an integer, got NULL',
    ]),
  },
  {
    name: 'an INTEGER above 2^53 read as a number throws the SqlDecodeError of the read, not the driver\'s ERR_OUT_OF_RANGE',
    check: (open) => {
      const db = open()
      db.exec('CREATE TABLE t (n INTEGER NOT NULL) STRICT; INSERT INTO t VALUES (9007199254740993)')
      const adapter = sqlite({ prepare: (sql) => db.prepare(sql) })
      const q: Query = { name: 'src/q.sql', text: 'SELECT n FROM t', writes: false }
      const [cells] = adapter.all(q, [])
      db.close()
      return same('int', thrown(() => int(cells?.[0], q, 'n')), 'src/q.sql: column n: expected an integer in the safe range, got a bigint')
    },
  },
  {
    name: 'unchecked<Row> on SQLite runs the text it is given and gives the decoded rows at once; a decode that refuses, with a typed read or with its own error, is a SqlDecodeError that names the statement',
    check: (open) => {
      const db = open()
      db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, name TEXT); INSERT INTO t VALUES (1, \'ann\'), (2, \'bob\')')
      const adapter = sqlite({ prepare: (sql) => db.prepare(sql) })
      const got = unchecked(adapter, UNCHECKED_TEXT, [2], readNamed)
      const failures = [thrown(() => unchecked(adapter, UNCHECKED_TEXT, [1], readIdAsText)), thrown(() => unchecked(adapter, UNCHECKED_TEXT, [1], readNothing))]
      db.close()
      return same('rows', got, [{ id: 2, name: 'bob' }]) ??
        same('failures', failures, [UNCHECKED_TEXT + ': column id: expected text, got a number', UNCHECKED_TEXT + ': no reading'])
    },
  },
  {
    name: 'sqlite(db): readBigInts: false disables setReadBigInts for unboxed numbers, falls back to bigint on RangeError so SqlDecodeError is preserved, honors AbortSignal, and Symbol.dispose finalizes cached statements',
    check: (open) => {
      const db = open()
      db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, n INTEGER NOT NULL) STRICT; INSERT INTO t VALUES (1, 42), (2, 9007199254740993)')
      const modes: boolean[] = []
      let disposed = 0
      const handle: SqliteHandle = {
        prepare: (sql) => {
          const inner = db.prepare(sql)
          const stmt: SqliteStatement = {
            columns: () => inner.columns(),
            all: (...params) => inner.all(...params),
            run: (...params) => inner.run(...params),
            setReadBigInts: (enabled) => { modes.push(enabled); inner.setReadBigInts(enabled) },
            setReturnArrays: (enabled) => inner.setReturnArrays(enabled),
            [Symbol.dispose]: () => { disposed++ },
          }
          return stmt
        },
      }
      const adapter = sqlite(handle)
      const fastQ: Query = { name: 'fast', text: 'SELECT id, n FROM t WHERE id = ?1', writes: false, readBigInts: false }
      const bigQ: Query = { name: 'big', text: 'SELECT n FROM t WHERE id = ?1', writes: false }
      const [safeRow] = adapter.all(fastQ, [1])
      const [overflowRow] = adapter.all(fastQ, [2])
      const [bigRow] = adapter.all(bigQ, [2])
      const ac = new AbortController()
      ac.abort(new Error('cancelled'))
      let abortMsg = 'no error'
      try { adapter.all(fastQ, [1], { signal: ac.signal }) } catch (e) { abortMsg = e instanceof Error ? e.message : String(e) }
      adapter[Symbol.dispose]()
      db.close()
      return same('fast unboxed', [typeof safeRow?.[0], typeof safeRow?.[1], safeRow?.[1]], ['number', 'number', 42]) ??
        same('modes', modes, [false, true, true]) ??
        same('overflow fallback', thrown(() => int(overflowRow?.[1], fastQ, 'n')), 'fast: column n: expected an integer in the safe range, got a bigint') ??
        same('bigint query', String(int64(bigRow?.[0], bigQ, 'n')), '9007199254740993') ??
        same('abort', abortMsg, 'cancelled') ??
        same('disposed', disposed, 3)
    },
  },
  {
    name: 'sqlite(db).one(): returns undefined on 0 rows, row array on 1 row, throws on >1 row or non-array row, honors AbortSignal, retries RangeError with readBigInts: true, and rethrows non-RangeError immediately',
    check: (open) => {
      const db = open()
      db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, n INTEGER NOT NULL) STRICT; INSERT INTO t VALUES (1, 42), (2, 9007199254740993)')
      const modes: boolean[] = []
      let allCalls = 0
      const adapter = sqlite({
        prepare: (sql) => {
          const inner = db.prepare(sql)
          const stmt: SqliteStatement = {
            columns: () => inner.columns(),
            all: (...params) => { allCalls++; return inner.all(...params) },
            run: (...params) => inner.run(...params),
            setReadBigInts: (enabled) => { modes.push(enabled); inner.setReadBigInts(enabled) },
            setReturnArrays: (enabled) => inner.setReturnArrays(enabled),
          }
          return stmt
        },
      })
      const oneQ: Query = { name: 'one', text: 'SELECT id, n FROM t WHERE id = ?1', writes: false, readBigInts: false }
      const multiQ: Query = { name: 'one', text: 'SELECT id FROM t ORDER BY id', writes: false, readBigInts: false }
      const missing = adapter.one(oneQ, [99])
      const single = adapter.one(oneQ, [1])
      const overflow = adapter.one(oneQ, [2])
      const tooMany = thrown(() => adapter.one(multiQ, []))
      const callsBeforeAbort = allCalls
      const ac = new AbortController()
      ac.abort(new Error('one-aborted'))
      let abortMsg = 'no error'
      try { adapter.one(oneQ, [1], { signal: ac.signal }) } catch (e) { abortMsg = e instanceof Error ? e.message : String(e) }
      const callsAfterAbort = allCalls
      db.close()

      const record: { [name: string]: SqlOutput } = {}
      record['id'] = 1
      const nonArrayRows: ({ [name: string]: SqlOutput } | SqlOutput[])[] = []
      nonArrayRows.push(record)
      const nonArrayHandle: SqliteHandle = {
        prepare: (): SqliteStatement => ({
          columns: (): SqliteColumn[] => [],
          all: () => nonArrayRows,
          run: EMPTY_RUN,
          setReadBigInts: () => {},
          setReturnArrays: () => {},
        }),
      }
      const nonArrayAdapter = sqlite(nonArrayHandle)
      const nonArrayErr = thrown(() => nonArrayAdapter.one(oneQ, [1]))

      const boom = new TypeError('driver failure')
      const errModes: boolean[] = []
      const errHandle: SqliteHandle = {
        prepare: (): SqliteStatement => ({
          columns: (): SqliteColumn[] => [],
          all: () => { throw boom },
          run: EMPTY_RUN,
          setReadBigInts: (enabled) => { errModes.push(enabled) },
          setReturnArrays: () => {},
        }),
      }
      const errAdapter = sqlite(errHandle)
      let caughtErr: unknown
      try { errAdapter.one(oneQ, [1]) } catch (e) { caughtErr = e }

      return same('0 and 1 row', [missing === undefined, single, typeof single?.[0], typeof single?.[1]], [true, [1, 42], 'number', 'number']) ??
        same('overflow retry', [modes, String(int64(overflow?.[1], oneQ, 'n'))], [[false, true, false], '9007199254740993']) ??
        same('errors', [tooMany, nonArrayErr], [
          'one: a statement annotated @one gave a second row',
          'one: the database gave a row that is not an array',
        ]) ??
        same('abort', [abortMsg, callsAfterAbort - callsBeforeAbort], ['one-aborted', 0]) ??
        same('non-RangeError rethrow', [caughtErr === boom, errModes], [true, [false]])
    },
  },
  {
    name: 'sqlite(db): run() and INSERT ... RETURNING with writes: true never disable readBigInts or double-execute on 64-bit values > 2^53',
    check: (open) => {
      const db = open()
      db.exec('CREATE TABLE t (id INTEGER PRIMARY KEY, n INTEGER NOT NULL) STRICT')
      const modes: boolean[] = []
      let runCalls = 0
      let allCalls = 0
      const adapter = sqlite({
        prepare: (sql) => {
          const inner = db.prepare(sql)
          const stmt: SqliteStatement = {
            columns: () => inner.columns(),
            all: (...params) => { allCalls++; return inner.all(...params) },
            run: (...params) => { runCalls++; return inner.run(...params) },
            setReadBigInts: (enabled) => { modes.push(enabled); inner.setReadBigInts(enabled) },
            setReturnArrays: (enabled) => inner.setReturnArrays(enabled),
          }
          return stmt
        },
      })
      const insertQ: Query = { name: 'ins', text: 'INSERT INTO t (id, n) VALUES (?1, ?2)', writes: true, readBigInts: false }
      const retQ: Query = { name: 'insRet', text: 'INSERT INTO t (id, n) VALUES (?1, ?2) RETURNING id, n', writes: true, readBigInts: false }
      const r = adapter.run(insertQ, [9007199254740993n, 1])
      const retRows = adapter.all(retQ, [9007199254740994n, 9007199254740995n])
      const [countRow] = adapter.all({ name: 'cnt', text: 'SELECT count(*) FROM t', writes: false }, [])
      db.close()
      return same('run once with bigint rowid', [runCalls, r.changes, typeof r.lastInsertRowid, String(r.lastInsertRowid)], [1, 1, 'bigint', '9007199254740993']) ??
        same('returning once with bigint cells', [allCalls, retRows.length, String(retRows[0]?.[0]), String(retRows[0]?.[1])], [2, 1, '9007199254740994', '9007199254740995']) ??
        same('modes and row count', [modes, String(countRow?.[0])], [[true, true, true], '2'])
    },
  },
]

// A row that runs the Postgres adapter over a scripted client (no server): it answers in order, and keeps each query config it got.
export interface AsyncRow {
  readonly name: string
  readonly check: () => Promise<string | undefined>
}

// What the wire gives for one cell: the type oid and its text (null for NULL).
type Wire = readonly [number, string | null]

// A client that answers each query with the next script entry: the wire rows (cells parsed by the `types` that the adapter sent, as pg does), and the row count.
type Answer = { readonly rows: readonly (readonly Wire[])[]; readonly rowCount: number | null; readonly command?: string; readonly error?: string }
function scripted(script: readonly Answer[]): { readonly client: PgClient; readonly calls: PgQuery[] } {
  const calls: PgQuery[] = []
  const client: PgClient = {
    query(config: PgQuery): Promise<PgResult> {
      const answer = script[calls.length]
      calls.push(config)
      if (answer === undefined) return Promise.reject(new Error('no answer scripted'))
      if (answer.error !== undefined) return Promise.reject(new Error(answer.error))
      const rows: PgResult['rows'] = []
      for (const wire of answer.rows) {
        const cells: SqlOutput[] = []
        const parsers = config.types
        for (const [oid, text] of wire) cells.push(text === null ? null : parsers.getTypeParser(oid, 'text')(text))
        rows.push(cells)
      }
      return Promise.resolve({ rows, rowCount: answer.rowCount, command: answer.command ?? '' })
    },
  }
  return { client, calls }
}

// What a promise ends with: its message, or a note that it did not fail.
function failed(run: () => Promise<unknown>): Promise<string> {
  return run().then(() => 'no error', (e: unknown) => (e instanceof Error ? e.message : String(e)))
}

const INT4 = 23
const INT8 = 20
const NUMERIC = 1700
const BOOL = 16
const TEXT = 25
const DATE = 1082
const TIMESTAMPTZ = 1184
const JSONB = 3802
const OPEN_MESSAGE = 'transaction: a transaction is open on this client; run the work on the tx that it gave you (pass tx to the function), and do not start another'
const ENDED_MESSAGE = 'transaction: this tx belongs to a transaction that has ended; run the work inside the callback, or on the handle that postgres(client) gave'
const ABORTED_MESSAGE = 'transaction: the server rolled the transaction back at COMMIT because a statement in it failed and the callback caught the error; let that error leave the callback'

export const asyncRows: readonly AsyncRow[] = [
  {
    name: 'postgres(client) calls query({ text, values, rowMode: \'array\', types }) and gives the rows as arrays; its type parser gives a number for int2, int4, float4 and float8, 0 or 1 for bool, and the server\'s text for every other type (int8, numeric, the date types, JSON)',
    check: async () => {
      const { client, calls } = scripted([{ rows: [[[INT4, '7'], [TEXT, 'x']]], rowCount: 1 }, { rows: [], rowCount: 3 }])
      const db = postgres(client)
      const rows = await db.all(Q, [1, 'a'])
      const done = await db.run(Q, [2])
      const types = calls[0]?.types
      const parsed = types === undefined ? [] : [21, 23, 700, 701, BOOL, INT8, NUMERIC, DATE, 1083, 1114, TIMESTAMPTZ, 114, JSONB, TEXT].map((oid) => types.getTypeParser(oid, 'text')(oid === BOOL ? 't' : '12'))
      return same('rows', [rows, done], [[[7, 'x']], { changes: 3 }]) ??
        same('config', calls.map((c) => [c.text, c.values, c.rowMode, c.types === types]), [['SELECT 1', [1, 'a'], 'array', true], ['SELECT 1', [2], 'array', true]]) ??
        same('parsers', parsed, [12, 12, 12, 12, 1, '12', '12', '12', '12', '12', '12', '12', '12', '12'])
    },
  },
  {
    name: 'a column of each Postgres type reaches its read as the type map says: int8 as bigint or as number, numeric, date and text as text, timestamptz as text or Date, bool as boolean, int4 as number, jsonb as JSON',
    check: async () => {
      const wire: readonly Wire[] = [[INT8, '9007199254740993'], [INT8, '42'], [NUMERIC, '1.50'], [DATE, '2026-01-02'], [TIMESTAMPTZ, '2026-01-02 03:04:05+00'], [BOOL, 't'], [INT4, '5'], [JSONB, '{"a":1}'], [INT4, null]]
      const { client } = scripted([{ rows: [wire], rowCount: 1 }])
      const [r] = await postgres(client).all(Q, [])
      if (r === undefined) return 'no row'
      return same('reads', [
        String(bigint(r[0], Q, 'a')), int8(r[1], Q, 'b'), text(r[2], Q, 'c'), text(r[3], Q, 'd'), text(r[4], Q, 'e'), date(r[4], Q, 'e').toISOString(),
        bool(r[5], Q, 'f'), int(r[6], Q, 'g'), JSON.stringify(jsonAny(r[7], Q, 'h')), intOrNull(r[8], Q, 'i'),
      ], ['9007199254740993', 42, '1.50', '2026-01-02', '2026-01-02 03:04:05+00', '2026-01-02T03:04:05.000Z', true, 5, '{"a":1}', null]) ??
        same('int8 over the safe range', thrown(() => int8(r[0], Q, 'a')), 'src/q.sql: column a: expected an integer in the safe range, got text')
    },
  },
  {
    name: 'postgres(client): @one throws on a second row, a row that is not an array throws, a command with no count of changes throws, and the client\'s own error passes through',
    check: async () => {
      const row: readonly Wire[] = [[INT4, '1']]
      const { client } = scripted([{ rows: [row, row], rowCount: 2 }, { rows: [row], rowCount: 1 }, { rows: [], rowCount: null }])
      const db = postgres(client)
      const named: Query = { name: 'src/one.sql', text: 'SELECT 1', writes: false }
      const record: { [name: string]: SqlOutput } = {}
      record['a'] = 1
      const objectRows: PgResult['rows'] = []
      objectRows.push(record)
      const objects: PgClient = { query: () => Promise.resolve({ rows: objectRows, rowCount: 1, command: 'SELECT' }) }
      return same('errors', [
        await failed(() => db.one(named, [])), await failed(async () => (await db.one(named, []))?.length),
        await failed(() => db.run(named, [])), await failed(() => postgres(objects).all(named, [])), await failed(() => postgres(client).all(named, [])),
      ], [
        'src/one.sql: a statement annotated @one gave a second row', 'no error', 'src/one.sql: the database gave no count of changes', 'src/one.sql: the database gave a row that is not an array', 'no answer scripted',
      ])
    },
  },
  {
    name: 'unchecked<Row> on Postgres gives a promise of the decoded rows, and a decode that refuses is a SqlDecodeError that names the statement',
    check: async () => {
      const { client, calls } = scripted([{ rows: [[[INT4, '7'], [TEXT, 'x']]], rowCount: 1 }, { rows: [[[INT4, '7'], [TEXT, 'x']]], rowCount: 1 }, { rows: [[[INT4, '7'], [TEXT, 'x']]], rowCount: 1 }])
      const db = postgres(client)
      const pending = unchecked(db, UNCHECKED_TEXT, [1], readNamed)
      const got = await pending
      const failures = [await failed(() => unchecked(db, UNCHECKED_TEXT, [1], readIdAsText)), await failed(() => unchecked(db, UNCHECKED_TEXT, [1], readNothing))]
      return same('promise', pending instanceof Promise, true) ??
        same('rows', [got, calls[0]?.text, calls[0]?.values], [[{ id: 7, name: 'x' }], UNCHECKED_TEXT, [1]]) ??
        same('failures', failures, [UNCHECKED_TEXT + ': column id: expected text, got a number', UNCHECKED_TEXT + ': no reading'])
    },
  },
  {
    name: 'pg.transaction sends BEGIN on the one client, gives the body a tx of the PgDb type whose calls use that client, COMMITs when the body returns its value, and a transaction after it works',
    check: async () => {
      const row: readonly Wire[] = [[INT4, '1']]
      const { client, calls } = scripted([{ rows: [], rowCount: null, command: 'BEGIN' }, { rows: [row], rowCount: 1 }, { rows: [], rowCount: 4 }, { rows: [], rowCount: null, command: 'COMMIT' }, { rows: [], rowCount: null, command: 'BEGIN' }, { rows: [], rowCount: null, command: 'COMMIT' }])
      const pdb = postgres(client)
      const inside = async (tx: PgDb): Promise<string> => {
        const rows = await tx.all(Q, [1])
        const done = await tx.run(Q, [2])
        return JSON.stringify([rows, done])
      }
      const first = await pdb.transaction(inside)
      const second = await pdb.transaction(() => Promise.resolve(2))
      return same('result', [first, second], ['[[[1]],{"changes":4}]', 2]) ??
        same('sent', calls.map((c) => c.text + ' ' + JSON.stringify(c.values)), ['BEGIN []', 'SELECT 1 [1]', 'SELECT 1 [2]', 'COMMIT []', 'BEGIN []', 'COMMIT []'])
    },
  },
  {
    name: 'pg.transaction refuses, with a message that names the fix, a transaction or a statement through the root handle while one is open, a transaction inside tx, and a statement through a tx after its transaction ended; each refusal sends nothing and the transaction it interrupts rolls back',
    check: async () => {
      const begin: Answer = { rows: [], rowCount: null, command: 'BEGIN' }
      const rollback: Answer = { rows: [], rowCount: null, command: 'ROLLBACK' }
      const { client, calls } = scripted([begin, rollback, begin, rollback, begin, rollback, begin, { rows: [], rowCount: null, command: 'COMMIT' }])
      const pdb = postgres(client)
      const nested = await failed(() => pdb.transaction((tx) => tx.transaction(() => Promise.resolve(1))))
      const concurrent = await failed(() => pdb.transaction(() => pdb.transaction(() => Promise.resolve(1))))
      const joined = await failed(() => pdb.transaction(async () => (await pdb.all(Q, [])).length))
      let leaked: PgDb | undefined
      await pdb.transaction((tx) => { leaked = tx; return Promise.resolve(1) })
      const ended = leaked === undefined ? 'no tx' : await failed(() => leaked === undefined ? Promise.resolve(0) : leaked.run(Q, []))
      return same('messages', [nested, concurrent, joined, ended], [OPEN_MESSAGE, OPEN_MESSAGE, OPEN_MESSAGE, ENDED_MESSAGE]) ??
        same('sent', calls.map((c) => c.text), ['BEGIN', 'ROLLBACK', 'BEGIN', 'ROLLBACK', 'BEGIN', 'ROLLBACK', 'BEGIN', 'COMMIT'])
    },
  },
  {
    name: 'pg.transaction: a BEGIN that fails rejects with the client\'s error and sends no ROLLBACK, and the handle runs a transaction after it',
    check: async () => {
      const { client, calls } = scripted([{ rows: [], rowCount: null, error: 'down' }, { rows: [], rowCount: null, command: 'BEGIN' }, { rows: [], rowCount: null, command: 'COMMIT' }])
      const pdb = postgres(client)
      return same('failed', [await failed(() => pdb.transaction(() => Promise.resolve(1))), await pdb.transaction(() => Promise.resolve(2)), calls.map((c) => c.text)], ['down', 2, ['BEGIN', 'BEGIN', 'COMMIT']])
    },
  },
  {
    name: 'pg.transaction ROLLBACKs and rethrows the same error when the body throws, also when the ROLLBACK fails; a COMMIT that the server ran as ROLLBACK (a failed statement the body caught) is a SqlTransactionError',
    check: async () => {
      const boom = new Error('boom')
      const { client, calls } = scripted([{ rows: [], rowCount: null, command: 'BEGIN' }, { rows: [], rowCount: null, command: 'ROLLBACK' }, { rows: [], rowCount: null, command: 'BEGIN' }])
      const pdb = postgres(client) // the second ROLLBACK has no answer scripted: the client rejects it
      const caught: unknown[] = []
      for (let i = 0; i < 2; i++) await pdb.transaction(() => Promise.reject(boom)).catch((e: unknown) => caught.push(e))
      const aborted = scripted([{ rows: [], rowCount: null, command: 'BEGIN' }, { rows: [], rowCount: null, command: 'ROLLBACK' }])
      const abortedError = await postgres(aborted.client).transaction(() => Promise.resolve(1)).then(() => 'no error', (e: unknown) => e)
      return same('same error', caught.map((e) => e === boom), [true, true]) ??
        same('sent', calls.map((c) => c.text), ['BEGIN', 'ROLLBACK', 'BEGIN', 'ROLLBACK']) ??
        same('aborted', [abortedError instanceof SqlTransactionError, abortedError instanceof Error ? abortedError.message : ''], [true, ABORTED_MESSAGE])
    },
  },
  {
    name: 'native SqlOutput cells (boolean, bigint, Date, number, string, Uint8Array) decode cleanly in runtime decoders and reject overflow or Invalid Date',
    check: async () => {
      const stamp = new Date('2026-01-02T03:04:05.000Z')
      const badDate = new Date(NaN)
      const rawBytes = new Uint8Array([9, 8])
      const row: readonly SqlOutput[] = [9007199254740993n, 42n, true, false, stamp, 7, 'ok', rawBytes]
      return same('decoded', [
        String(bigint(row[0], Q, 'a')),
        int8(row[1], Q, 'b'),
        bool(row[2], Q, 'c'),
        bool(row[3], Q, 'd'),
        date(row[4], Q, 'e').toISOString(),
        int(row[5], Q, 'f'),
        text(row[6], Q, 'g'),
        blob(row[7], Q, 'h').length,
      ], ['9007199254740993', 42, true, false, '2026-01-02T03:04:05.000Z', 7, 'ok', 2]) ??
        same('errors', [
          thrown(() => int8(row[0], Q, 'a')),
          thrown(() => date(badDate, Q, 'e')),
        ], [
          'src/q.sql: column a: expected an integer in the safe range, got a bigint',
          'src/q.sql: column e: expected a timestamp, got a Date',
        ])
    },
  },
  {
    name: 'postgres(client): AbortSignal cancels before query and forwards signal; beginTransaction + Symbol.asyncDispose auto-rolls back uncommitted transactions and is a no-op after commit',
    check: async () => {
      const begin: Answer = { rows: [], rowCount: null, command: 'BEGIN' }
      const commit: Answer = { rows: [], rowCount: null, command: 'COMMIT' }
      const rollback: Answer = { rows: [], rowCount: null, command: 'ROLLBACK' }
      const row: Answer = { rows: [[[INT4, '1']]], rowCount: 1, command: 'SELECT' }
      const { client, calls } = scripted([row, begin, row, commit, begin, row, rollback])
      const pdb = postgres(client)
      const liveAc = new AbortController()
      await pdb.all(Q, [], { signal: liveAc.signal })
      const deadAc = new AbortController()
      deadAc.abort(new Error('aborted'))
      const abortedMsg = await failed(() => pdb.all(Q, [], { signal: deadAc.signal }))
      const tx1 = await pdb.beginTransaction()
      await tx1.all(Q, [1])
      await tx1.commit()
      await tx1[Symbol.asyncDispose]()
      const tx2 = await pdb.beginTransaction()
      await tx2.all(Q, [2])
      await tx2[Symbol.asyncDispose]()
      return same('signal', [calls[0]?.signal === liveAc.signal, abortedMsg], [true, 'aborted']) ??
        same('sent', calls.map((c) => c.text), ['SELECT 1', 'BEGIN', 'SELECT 1', 'COMMIT', 'BEGIN', 'SELECT 1', 'ROLLBACK'])
    },
  },
  {
    name: 'postgres(client): aborted signal on rollback(), commit(), or before transaction() COMMIT always rolls back and leaves the handle usable',
    check: async () => {
      const begin: Answer = { rows: [], rowCount: null, command: 'BEGIN' }
      const rollback: Answer = { rows: [], rowCount: null, command: 'ROLLBACK' }
      const row: Answer = { rows: [[[INT4, '1']]], rowCount: 1, command: 'SELECT' }
      const { client, calls } = scripted([
        begin, rollback, row,
        begin, rollback, row,
        begin, rollback, row,
        begin, { rows: [], rowCount: null, error: 'commit-down' }, rollback, row,
      ])
      const pdb = postgres(client)
      const deadAc = new AbortController()
      deadAc.abort(new Error('already-aborted'))

      const tx1 = await pdb.beginTransaction()
      await tx1.rollback({ signal: deadAc.signal })
      const afterRollback = await pdb.all(Q, [])

      const tx2 = await pdb.beginTransaction()
      const commitAbortMsg = await failed(() => tx2.commit({ signal: deadAc.signal }))
      const afterCommitAbort = await pdb.all(Q, [])

      const midAc = new AbortController()
      const txAbortMsg = await failed(() => pdb.transaction(async () => {
        midAc.abort(new Error('mid-aborted'))
        return 1
      }, { signal: midAc.signal }))
      const afterTxAbort = await pdb.all(Q, [])

      const commitFailMsg = await failed(() => pdb.transaction(() => Promise.resolve(1)))
      const afterCommitFail = await pdb.all(Q, [])

      return same('messages', [commitAbortMsg, txAbortMsg, commitFailMsg], ['already-aborted', 'mid-aborted', 'commit-down']) ??
        same('usable after', [afterRollback, afterCommitAbort, afterTxAbort, afterCommitFail], [[[1]], [[1]], [[1]], [[1]]]) ??
        same('sent', calls.map((c) => c.text), [
          'BEGIN', 'ROLLBACK', 'SELECT 1',
          'BEGIN', 'ROLLBACK', 'SELECT 1',
          'BEGIN', 'ROLLBACK', 'SELECT 1',
          'BEGIN', 'COMMIT', 'ROLLBACK', 'SELECT 1',
        ])
    },
  },
  {
    name: 'unchecked<Row> forwards QueryOptions.signal on both SQLite and Postgres handles',
    check: async () => {
      const deadAc = new AbortController()
      deadAc.abort(new Error('unchecked-aborted'))
      let prepareCalls = 0
      const sqliteHandle: SqliteHandle = {
        prepare: (): SqliteStatement => {
          prepareCalls++
          return {
            columns: (): SqliteColumn[] => [],
            all: (): ({ [name: string]: SqlOutput } | SqlOutput[])[] => [],
            run: EMPTY_RUN,
            setReadBigInts: () => {},
            setReturnArrays: () => {},
          }
        },
      }
      const sqliteDb = sqlite(sqliteHandle)
      let sqliteMsg = 'no error'
      try { unchecked(sqliteDb, UNCHECKED_TEXT, [1], readNamed, { signal: deadAc.signal }) } catch (e) { sqliteMsg = e instanceof Error ? e.message : String(e) }
      const { client, calls } = scripted([{ rows: [[[INT4, '7'], [TEXT, 'x']]], rowCount: 1 }])
      const pgDb = postgres(client)
      const pgMsg = await failed(() => unchecked(pgDb, UNCHECKED_TEXT, [1], readNamed, { signal: deadAc.signal }))
      const pgCallsAfterAbort = calls.length
      const liveAc = new AbortController()
      const rows = await unchecked(pgDb, UNCHECKED_TEXT, [1], readNamed, { signal: liveAc.signal })
      return same('sqlite abort', [sqliteMsg, prepareCalls], ['unchecked-aborted', 0]) ??
        same('postgres abort', [pgMsg, pgCallsAfterAbort], ['unchecked-aborted', 0]) ??
        same('postgres forward', [rows, calls[0]?.signal === liveAc.signal], [[{ id: 7, name: 'x' }], true])
    },
  },
]
