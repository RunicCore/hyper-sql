// json_group_array(json_object(...)) is a list of rows: the mapper reads the key and value pairs and writes the type and the check that the read runs once.
// A column or a literal is typed from the schema, so `note` is string | null and `public` is 0 | 1 (a SQLite INTEGER with `-- @type boolean` is 0 or 1 inside JSON, not a boolean).
// json_group_array gives [] over no rows, never NULL: `titles` is string[].
// The same list as a correlated scalar subquery, `(SELECT json_group_array(json_object(..)) FROM posts p WHERE p.user_id = u.id)`, is typed in the subquery's own scope with `u` visible: it aggregates with no GROUP BY, HAVING or LIMIT, so it always gives one row, and `usersPostsOrEmpty` shows `[]` for a user with no posts.
// With a GROUP BY, HAVING, LIMIT, OFFSET or a set operation in the subquery it can give no row, and the column is `| null`.
// A value is read by its declared type: INTEGER is a number that the check keeps within 2^53, so `CAST(stars AS INTEGER)` is a number and a larger one throws (`starsOf`).
// REAL is a double, TEXT a string; NUMERIC, DECIMAL, DATE, BLOB and ANY are `unknown`, so cast them in the SQL to give them a type.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { starsOf } from './src/stars-of.sql'
import { titlesOf } from './src/titles-of.sql'
import { usersPostsOrEmpty } from './src/users-posts-or-empty.sql'
import { usersWithPosts } from './src/users-with-posts.sql'
import { addPost, addUser } from './src/seed.sql'

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addUser(db, { id: 1, name: 'Mara Lind' })
  addUser(db, { id: 2, name: 'Tomas Reyes' })
  addUser(db, { id: 3, name: 'Ines Okafor' })
  addPost(db, { id: 1, userId: 1, title: 'The Salt Road', note: null, stars: '5', public: true })
  addPost(db, { id: 2, userId: 1, title: 'Night Ferries', note: 'draft', stars: '3', public: false })
  addPost(db, { id: 3, userId: 2, title: 'Harbour Lights', note: null, stars: '9007199254740993', public: true })
  const out: string[] = []
  for (const u of usersWithPosts(db, {})) out.push(u.name + ': ' + u.posts.map((p) => p.title + (p.note === null ? '' : ' (' + p.note + ')') + (p.public === 1 ? ' public' : '')).join(', '))
  out.push(JSON.stringify(usersWithPosts(db, {})[0]))
  for (const u of usersPostsOrEmpty(db, {})) out.push(u.name + ' has ' + String(u.posts.length) + ' posts')
  out.push(JSON.stringify(titlesOf(db, { userId: 1 })))
  out.push(JSON.stringify(titlesOf(db, { userId: 3 })))
  out.push(JSON.stringify(starsOf(db, { userId: 1 })))
  try {
    out.push(JSON.stringify(starsOf(db, { userId: 2 })))
  } catch (e) {
    out.push(e instanceof Error ? e.message : 'thrown')
  }
  return out
}
