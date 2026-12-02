// The sample program of the generated Postgres modules (test/run.js writes them next to it, from the committed sql.lock): the
// asynchronous functions over `postgres(client)`, the reads and binds of each type, a statement with marks, a list, and a database that breaks the claims.
// The client is scripted: it answers each query with the next wire rows, parsed by the `types` that the adapter sent (as pg does), and records
// the text and values it was sent. It imports no node module and no HyperTS module, so Node and a HyperTS build run the same code.
import { SqlDecodeError, pgTypes, postgres } from '@exprtlabs/hyper-sql'
import type { PgClient, PgQuery, PgResult, SqlOutput } from '@exprtlabs/hyper-sql'
import type { PgDb } from '@exprtlabs/hyper-sql/check'
import { addPerson } from './src/add-person.sql.ts'
import { countPeople } from './src/count-people.sql.ts'
import { findPeople } from './src/find-people.sql.ts'
import { personById } from './src/person-by-id.sql.ts'
import { prefsOf } from './src/prefs-of.sql.ts'
import { setPrefs } from './src/set-prefs.sql.ts'

// What the wire gives for one cell: the type oid and the text (null for NULL).
type Wire = readonly [number, string | null]

interface Answer {
  readonly rows: readonly (readonly Wire[])[]
  readonly rowCount: number | null
}

const INT4 = 23
const INT8 = 20
const FLOAT8 = 701
const BOOL = 16
const NUMERIC = 1700
const TEXT = 25
const DATE = 1082
const TIMESTAMPTZ = 1184
const JSONB = 3802
const MOOD = 16385 // the oid of an enum: any other type is text

// JSON text with each bigint as the string "<digits>n" (the native build has no JSON.stringify replacer).
function show(v: unknown): string {
  if (v === undefined) return 'undefined'
  if (typeof v === 'bigint') return JSON.stringify(v.toString() + 'n')
  if (Array.isArray(v)) return '[' + v.map((x: unknown) => show(x)).join(',') + ']'
  if (typeof v === 'object' && v !== null) return '{' + Object.entries(v).map(([k, x]) => JSON.stringify(k) + ':' + show(x)).join(',') + '}'
  return JSON.stringify(v)
}

// A client that gives the answers in order and writes each query it was sent to `out`.
function scripted(answers: readonly Answer[], out: string[]): PgClient {
  let n = 0
  return {
    query(config: PgQuery): Promise<PgResult> {
      out.push(config.text + ' | ' + show(config.values))
      const answer = answers[n++]
      if (answer === undefined) return Promise.reject(new Error('no answer scripted'))
      const rows: PgResult['rows'] = []
      for (const wire of answer.rows) {
        const cells: SqlOutput[] = []
        const parsers = config.types ?? pgTypes
        for (const [oid, text] of wire) cells.push(text === null ? null : parsers.getTypeParser(oid, 'text')(text))
        rows.push(cells)
      }
      return Promise.resolve({ rows, rowCount: answer.rowCount, command: '' })
    },
  }
}

// What `f` threw: the message of a SqlDecodeError.
async function decoded(f: () => Promise<unknown>): Promise<string> {
  try {
    await f()
    return 'no error'
  } catch (e) {
    return e instanceof SqlDecodeError ? e.message : 'other error'
  }
}

const ANN: readonly Wire[] = [[INT8, '1'], [TEXT, 'ann'], [INT4, '30'], [FLOAT8, '1.5'], [BOOL, 't'], [NUMERIC, '12.50'], [DATE, '2000-01-02'], [TIMESTAMPTZ, '2026-01-02 03:04:05+00'], [MOOD, 'ok']]

function id(n: number): bigint {
  return BigInt(n)
}

export async function program(): Promise<string[]> {
  const out: string[] = []
  const answers: Answer[] = [
    { rows: [], rowCount: 1 },
    { rows: [ANN], rowCount: 1 },
    { rows: [], rowCount: 0 },
    { rows: [[[INT8, '3']]], rowCount: 1 },
    { rows: [[[INT8, '1'], [TEXT, 'ann']], [[INT8, '2'], [TEXT, 'bob']]], rowCount: 2 },
    { rows: [[[INT8, '2'], [TEXT, 'bob'], [INT4, null]]], rowCount: 1 },
    { rows: [[[INT8, '1'], [JSONB, '{"theme":"dark"}'], [JSONB, '{"n":[1,2]}']]], rowCount: 1 },
    { rows: [], rowCount: 1 },
  ]
  const db = postgres(scripted(answers, out))
  out.push(show(await addPerson(db, { name: 'ann', age: 30, active: true, born: '2000-01-02' })))
  out.push(show(await personById(db, { id: id(1) })))
  out.push(show(await personById(db, { id: id(9) })))
  out.push(show(await countPeople(db, {})))
  out.push(show(await findPeople(db, { limit: 5, order: 'byName' })))
  out.push(show(await findPeople(db, { limit: 5, name: 'bob', ids: [id(1), id(2)], withAge: true, order: 'byId' })))
  out.push(show(await prefsOf(db, { id: id(1) })))
  out.push(show(await setPrefs(db, { id: id(1), prefs: { theme: 'dark' }, extra: { n: [1, 2] } })))
  // A database that breaks what the schema claims: a second row for @one, a NULL name, an enum label that is none, JSON that the check refuses, no count of changes.
  const broken = postgres(scripted([
    { rows: [ANN, ANN], rowCount: 2 },
    { rows: [[[INT8, '1'], [TEXT, null], ...ANN.slice(2)]], rowCount: 1 },
    { rows: [[...ANN.slice(0, 8), [MOOD, 'bogus']]], rowCount: 1 },
    { rows: [[[INT8, '1'], [JSONB, '{"theme":1}'], [JSONB, 'null']]], rowCount: 1 },
    { rows: [], rowCount: null },
  ], out))
  out.push(await decoded(() => personById(broken, { id: id(1) })))
  out.push(await decoded(() => personById(broken, { id: id(1) })))
  out.push(await decoded(() => personById(broken, { id: id(1) })))
  out.push(await decoded(() => prefsOf(broken, { id: id(1) })))
  out.push(await decoded(() => addPerson(broken, { name: 'x', age: null, active: false, born: null })))
  return out
}

// The same statements on a real server (test/run.js, with PGURL): the database of `db` holds schema.sql and no row. `seen` is the time of the insert, so only its type is shown.
export async function liveProgram(db: PgDb): Promise<string[]> {
  const out: string[] = []
  out.push(show(await addPerson(db, { name: 'ann', age: 30, active: true, born: '2000-01-02' })))
  out.push(show(await addPerson(db, { name: 'bob', age: null, active: false, born: null })))
  const ann = await personById(db, { id: id(1) })
  out.push(show(ann === undefined ? ann : { ...ann, seen: typeof ann.seen }))
  out.push(show(await personById(db, { id: id(9) })))
  out.push(show(await countPeople(db, {})))
  out.push(show(await findPeople(db, { limit: 5, order: 'byName' })))
  out.push(show(await findPeople(db, { limit: 1, order: 'byId' })))
  out.push(show(await findPeople(db, { limit: 5, name: 'bob', ids: [id(1), id(2)], withAge: true, order: 'byId' })))
  out.push(show(await setPrefs(db, { id: id(1), prefs: { theme: 'dark' }, extra: { n: [1, 2] } })))
  out.push(show(await prefsOf(db, { id: id(1) })))
  out.push(show(await prefsOf(db, { id: id(2) })))
  return out
}
