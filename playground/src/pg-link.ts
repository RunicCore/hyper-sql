// A run of a Postgres program in a schema of its own (T-99): the one function that the page's Run (run.ts) and the Node tests (test/project.js) share. The client is the package's own wire client
// (pg-client.ts) on the pull's Session, through the `connect` of a Host (the Node socket, or the tab's PGlite door), or a real driver that gives the same Link. Pure: no node:* import.
import { toHex } from '../../src/digest.ts'
import type { Host } from '../../src/host.ts'
import { openSession } from '../../src/pull/pg/session.ts'
import type { Connection } from '../../src/pull/pg/session.ts'
import type { PgClient } from '../../src/runtime/types.ts'
import { pgClient } from './pg-client.ts'

export const messageOf = (e: unknown): string => (e instanceof Error ? e.message : String(e))

// A connected Postgres client and the plain SQL of its connection. `simple` gives { kind: 'error' } when the server refuses the SQL (more than one statement is fine); `lost` gives the first
// error that the connection raised on its own (an idle connection that the server ended), or undefined.
export interface Link {
  readonly client: PgClient
  simple(sql: string): Promise<{ readonly kind: 'rows' } | { readonly kind: 'error'; readonly message: string }>
  close(): Promise<void>
  lost(): unknown
}

// A Link over the package's own wire client (pg-client.ts on the package's Session), through the `connect` of `host`: the Node host's socket, or the tab's PGlite door.
export async function wireLink(host: Pick<Host, 'connect' | 'sha256' | 'randomBytes'>, c: Connection): Promise<Link> {
  const opened = await openSession(host, c)
  if (opened.kind === 'refused') throw new Error(opened.message)
  const { session } = opened
  return { client: pgClient(session), simple: (sql) => session.simple(sql), close: () => Promise.resolve(session.close()), lost: () => undefined }
}

export type Outcome<T> = { readonly failure: undefined; readonly value: T } | { readonly failure: string }

// `body(client)` over the connected `link`, with `schema` applied in a schema of its own (a name that no other run shares), dropped after the body, and only when this run made it. No transaction
// wraps the body, so the adapter's own BEGIN, COMMIT and ROLLBACK work in it; a run that dies leaves only its own named schema. What goes wrong after the body (the DROP, the close, a connection
// that was lost) is added to the failure, or to the message of the error that the body threw (which is thrown again, the original as its cause); it never hides another failure.
export async function inSchema<T>(link: Link, schema: string, entropy: Pick<Host, 'randomBytes'>, body: (client: PgClient) => Promise<T>): Promise<Outcome<T>> {
  const name = 'hyper_sql_run_' + toHex(entropy.randomBytes(8))
  let result: Outcome<T> = { failure: 'the run did not finish' }
  let thrown: { readonly error: unknown } | undefined
  let created = false
  try {
    const applied = await link.simple('CREATE SCHEMA ' + name + '; SET search_path = ' + name + ', public; ' + schema) // one implicit transaction: a refused schema leaves no schema
    created = applied.kind !== 'error'
    result = applied.kind === 'error' ? { failure: applied.message } : { failure: undefined, value: await body(link.client) }
  } catch (e) {
    thrown = { error: e }
  }
  const after: string[] = []
  if (created) {
    const dropped = await link.simple('DROP SCHEMA IF EXISTS ' + name + ' CASCADE').catch((e: unknown) => ({ kind: 'error', message: messageOf(e) }))
    if (dropped.kind === 'error') after.push('DROP SCHEMA ' + name + ': ' + dropped.message)
  }
  await link.close().catch((e: unknown) => { after.push('close: ' + messageOf(e)) })
  const lost = link.lost()
  if (lost !== undefined) after.push('connection: ' + messageOf(lost))
  if (thrown !== undefined) {
    if (after.length === 0) throw thrown.error
    throw new Error([messageOf(thrown.error), ...after].join('; '), { cause: thrown.error })
  }
  if (after.length === 0) return result
  return { failure: [...(result.failure === undefined ? [] : [result.failure]), ...after].join('; ') }
}
