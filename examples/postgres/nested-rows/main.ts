// json_agg(json_build_object(...)) is a list of rows: the mapper reads the key and value pairs and writes the type and the check that the read runs once.
// Inside JSON an int8 is a number (the check refuses a value above 2^53) and a timestamp is the text that JSON gives; `posted_at` is also null where the column is.
// json_agg over no rows is NULL: `maybePostsOf` is a list or null, and coalesce(json_agg(..), '[]') in `postsOf` is always a list. With a GROUP BY, as in `usersWithPosts`, a group has a row, so it is a list.
// Not with a ROLLUP, CUBE, GROUPING SETS or (): its grand-total row also exists over no rows, so `rollupPostsOf` is a list or null.
// A correlated scalar subquery, `(SELECT json_agg(json_build_object(..)) FROM posts p WHERE p.user_id = u.id)`, is typed in the subquery's own scope with `u` visible. It aggregates with no GROUP BY, HAVING or LIMIT, so it gives one row, and json_agg over no rows is NULL: `usersPostsOrNull` has `posts: .. | null` (null for a user with no posts), and coalesce((SELECT json_agg(..) ..), '[]') in `usersPostsOrEmpty` is a list.
// With a GROUP BY, HAVING, LIMIT, OFFSET or a set operation in the subquery, the column is `| null` also for json_group_array on SQLite: the subquery can give no row.
// A numeric is `unknown` inside JSON, because a JSON number is a double and the parse rounds its digits: cast it in the SQL (`price::text` is exact, `price::float8` is a number) or select it as its own column.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { maybePostsOf } from './src/maybe-posts-of.sql'
import { postsOf } from './src/posts-of.sql'
import { pricesOf } from './src/prices-of.sql'
import { rollupPostsOf } from './src/rollup-posts-of.sql'
import { usersPostsOrEmpty } from './src/users-posts-or-empty.sql'
import { usersPostsOrNull } from './src/users-posts-or-null.sql'
import { usersWithPosts } from './src/users-with-posts.sql'
import { addHugePost, addPost, addUser } from './src/seed.sql'

async function attempt(f: () => Promise<unknown>): Promise<string> {
  try {
    return JSON.stringify(await f())
  } catch (e) {
    return e instanceof Error ? e.message : 'thrown'
  }
}

export async function program(db: PgDb): Promise<string[]> {
  await addUser(db, { id: 1, name: 'Mara Lind' })
  await addUser(db, { id: 2, name: 'Tomas Reyes' })
  await addUser(db, { id: 3, name: 'Ines Okafor' })
  await addPost(db, { id: 1, userId: 1, title: 'The Salt Road', views: 1200n, price: '12.50', postedAt: '2026-03-01T10:00:00Z' })
  await addPost(db, { id: 2, userId: 1, title: 'Night Ferries', views: 85n, price: '3.14159265358979323846', postedAt: null })
  await addPost(db, { id: 3, userId: 2, title: 'Harbour Lights', views: 40n, price: '7', postedAt: null })
  const out: string[] = []
  for (const u of await usersWithPosts(db, {})) out.push(u.name + ': ' + u.posts.map((p) => p.title + ' ' + String(p.views) + (p.posted_at === null ? '' : ' posted')).join(', '))
  for (const u of await usersPostsOrNull(db, {})) out.push(u.name + ': ' + (u.posts === null ? 'null' : String(u.posts.length)))
  for (const u of await usersPostsOrEmpty(db, {})) out.push(u.name + ': ' + String(u.posts.length))
  out.push(JSON.stringify(await postsOf(db, { userId: 1 })))
  out.push(JSON.stringify(await postsOf(db, { userId: 3 })))
  out.push(JSON.stringify(await maybePostsOf(db, { userId: 1 })))
  out.push(JSON.stringify(await maybePostsOf(db, { userId: 3 })))
  out.push(JSON.stringify(await rollupPostsOf(db, { userId: 3 })))
  out.push(JSON.stringify(await pricesOf(db, { userId: 1 })))
  await addHugePost(db, {})
  out.push(await attempt(() => usersWithPosts(db, {})))
  return out
}
