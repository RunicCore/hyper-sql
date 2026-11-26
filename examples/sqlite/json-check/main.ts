// A TEXT column that holds JSON: `-- @type AuthorProfile check isAuthorProfile from './src/profile.ts'` in schema.sql gives it the type AuthorProfile, and tsc checks that the
// function is a type guard for it. A read parses the text and runs the check, a bind writes JSON text after the check accepts the value, and text that fails
// either one throws (addBrokenAuthors in src/seed.sql writes two rows that the check refuses, as plain SQL text, so the reads of id 2 and 3 throw).
// The annotation is refused on a column that is not TEXT ("the check form reads JSON text").
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { addAuthor } from './src/add-author.sql'
import { profileOf } from './src/profile-of.sql'
import { addBrokenAuthors } from './src/seed.sql'

function attempt(f: () => unknown): string {
  try {
    return JSON.stringify(f())
  } catch (e) {
    return e instanceof Error ? e.message : 'thrown'
  }
}

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  const out: string[] = []
  out.push(JSON.stringify(addAuthor(db, { name: 'Mara Lind', profile: { website: 'https://example.org/lind', genres: ['travel', 'fiction'] } })))
  addBrokenAuthors(db, {})
  out.push('id 1: ' + attempt(() => profileOf(db, { id: 1 })))
  out.push('id 2: ' + attempt(() => profileOf(db, { id: 2 })))
  out.push('id 3: ' + attempt(() => profileOf(db, { id: 3 })))
  return out
}
