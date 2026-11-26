// The sample program of the generated modules (test/run.js writes them next to it, from the pull's lock; `schema` is db/schema.sql): the reads, the binds,
// a statement with marks and a database that breaks the claims. It imports no node module and no HyperTS module, so Node and a HyperTS build run the same code.
import { SqlDecodeError, sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { activeUsers } from './src/active-users.sql.ts'
import { addUser } from './src/add-user.sql.ts'
import { bioOf } from './src/bio-of.sql.ts'
import { byName } from './src/by-name.sql.ts'
import { findUsers } from './src/find-users.sql.ts'
import { oneUser } from './src/one-user.sql.ts'
import { prefsOf } from './src/prefs-of.sql.ts'
import { rename } from './src/rename.sql.ts'
import { setPrefs } from './src/set-prefs.sql.ts'
import { ticketById } from './src/ticket-by-id.sql.ts'
import { topAuthors } from './src/top-authors.sql.ts'
import { userById } from './src/user-by-id.sql.ts'

export interface Db extends SqliteHandle {
  exec(sql: string): void
}

function id(n: number): number {
  return n
}

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

// What `f` threw: the message of a SqlDecodeError.
function decoded(f: () => unknown): string {
  try {
    f()
    return 'no error'
  } catch (e) {
    return e instanceof SqlDecodeError ? e.message : 'other error'
  }
}

export function program(open: () => Db, schema: string): string[] {
  const raw = open()
  raw.exec(schema)
  raw.exec("INSERT INTO posts (author_id, at) VALUES (1, '2026-01-02'), (1, '2026-01-03'), (2, '2026-01-01')")
  const db = sqlite(raw)
  const out: string[] = []
  const added = [addUser(db, { name: 'ann', active: true }), addUser(db, { name: 'bob', active: false }), addUser(db, { name: 'cy', active: true })]
  out.push(show(added.map((r) => r.changes)))
  raw.exec("UPDATE users SET bio = 'hi' WHERE id = 1")
  out.push(show(userById(db, { id: id(1) })))
  out.push(show(userById(db, { id: id(9) })))
  out.push(show(topAuthors(db, { min: id(1), limit: 5 })))
  out.push(show(activeUsers(db, { ids: [id(1), id(2)] })))
  out.push(show(bioOf(db, {})))
  out.push(show(findUsers(db, { limit: 5, order: 'byName' })))
  out.push(show(findUsers(db, { limit: 5, name: 'bob', withBio: true })))
  out.push(show(findUsers(db, { limit: 5, ids: [id(1), id(3)], order: 'byId' })))
  out.push(show(rename(db, { id: id(2), name: 'rob', bio: null }).changes))
  out.push(show(rename(db, { id: id(3), name: 'cyd' }).changes))
  out.push(show(byName(db, { name: 'rob' })))
  out.push(show(oneUser(db, { id: id(1), withName: true })))
  // A JSON column with its check function: the value is stringified on the way in and parsed and checked on the way out.
  out.push(show(setPrefs(db, { body: { theme: 'dark' } }).changes))
  out.push(show(prefsOf(db, { id: id(1) })))
  raw.exec("INSERT INTO prefs (body) VALUES ('{bad'), ('{\"theme\":1}')")
  out.push(decoded(() => prefsOf(db, { id: id(2) })))
  out.push(decoded(() => prefsOf(db, { id: id(3) })))
  // A union of labels, of text or of numbers, is read as one of its labels.
  raw.exec("INSERT INTO tickets (status, priority) VALUES ('open', 2), ('bogus', 1), ('closed', 7)")
  out.push(show(ticketById(db, { id: id(1) })))
  out.push(decoded(() => ticketById(db, { id: id(2) })))
  out.push(decoded(() => ticketById(db, { id: id(3) })))
  // A database that breaks what the annotations claim: a NULL name, two rows for @one.
  const weak = open()
  weak.exec('CREATE TABLE users (id INTEGER PRIMARY KEY, name, bio TEXT, active INTEGER)')
  weak.exec("INSERT INTO users VALUES (1, NULL, NULL, 2), (2, 'x', NULL, 1), (3, 'x', NULL, 1)")
  const broken = sqlite(weak)
  out.push(decoded(() => userById(broken, { id: id(1) })))
  out.push(decoded(() => byName(broken, { name: 'x' })))
  out.push(decoded(() => activeUsers(broken, { ids: [id(1)] })))
  return out
}
