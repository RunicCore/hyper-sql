// A column of a LATERAL subquery, a table function (unnest, generate_series) or a VALUES list needs no -- @col annotation at the top of a statement: Postgres gives
// its type, and the column is that type or null, as an expression is. top-comments.sql takes the two most liked comments of each post with LATERAL; its
// `-- @col body: string` drops the null of body (likes stays number | null, id is a column of posts). tags.sql unnests an array column, series.sql counts, labels.sql reads a VALUES list.
import type { PgDb } from '@exprtlabs/hyper-sql'
import { labels } from './src/labels.sql'
import { series } from './src/series.sql'
import { addComment, addPost } from './src/seed.sql'
import { tags } from './src/tags.sql'
import { topComments } from './src/top-comments.sql'

function show(v: unknown): string {
  return v === undefined ? 'undefined' : JSON.stringify(v)
}

export async function program(db: PgDb): Promise<string[]> {
  await addPost(db, { id: 1, title: 'Harbour notes', tags: ['sea', 'ferry'] })
  await addPost(db, { id: 2, title: 'Fog', tags: ['weather'] })
  await addComment(db, { id: 1, postId: 1, body: 'lovely', likes: 3 })
  await addComment(db, { id: 2, postId: 1, body: 'agreed', likes: 9 })
  await addComment(db, { id: 3, postId: 1, body: 'meh', likes: 1 })
  await addComment(db, { id: 4, postId: 2, body: 'grey', likes: 2 })
  return [...(await topComments(db, {})).map(show), ...(await tags(db, {})).map(show), ...(await series(db, { count: 3 })).map(show), ...(await labels(db, {})).map(show)]
}
