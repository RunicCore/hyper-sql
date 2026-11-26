// The SELECT of an INSERT gives no row, so the names of its list are free: tag-post.sql selects p.id and t.id, and the build does not ask for
// an alias. Each item takes the type of the column it goes to, by position: in attach-tags.sql `:postId` is the type of post_id (number), and the
// bare `value` of json_each(:tagIds) makes `tagIds` a list of the type of tag_id (number[]), bound as JSON text like `IN (SELECT value FROM json_each(:p))`.
import { sqlite } from '@exprtlabs/hyper-sql'
import type { SqliteHandle } from '@exprtlabs/hyper-sql'
import { attachTags } from './src/attach-tags.sql'
import { addPost, addTag } from './src/seed.sql'
import { tagPost } from './src/tag-post.sql'
import { tagsOfPosts } from './src/tags-of-posts.sql'

export function program(raw: SqliteHandle): string[] {
  const db = sqlite(raw)
  addPost(db, { id: 1, title: 'Harbour Lights' })
  addPost(db, { id: 2, title: 'Night Ferries' })
  addTag(db, { id: 10, label: 'sea' })
  addTag(db, { id: 11, label: 'night' })
  addTag(db, { id: 12, label: 'light' })
  tagPost(db, { title: 'Harbour Lights', label: 'sea' })
  attachTags(db, { postId: 2, tagIds: [10, 11, 12] })
  attachTags(db, { postId: 1, tagIds: [] })
  return [JSON.stringify(tagsOfPosts(db, {}))]
}
