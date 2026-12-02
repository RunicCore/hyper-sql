// A minimal PgClient over the package's own Session (src/pull/pg/session.ts), for the live rows and the tab's Run: the extended protocol (Parse, Bind,
// Describe, Execute, Sync), text format both ways, on the one connection of the session. It is not a driver: a real client (pg) is
// the adapter's client in an app. Pure: no node:* import.
import { sync } from '../../src/pull/pg/frames.ts'
import type { Session } from '../../src/pull/pg/session.ts'
import { pgTypes } from '../../src/runtime/postgres.ts'
import type { PgClient, PgQuery, PgResult, SqlValue, SqlOutput } from '../../src/runtime/types.ts'

const encoder = new TextEncoder()

function int16(n: number): number[] {
  return [(n >> 8) & 255, n & 255]
}

function int32(n: number): number[] {
  return [...int16(n >> 16), ...int16(n & 65535)]
}

const cstr = (s: string): number[] => [...encoder.encode(s), 0]

// A message with a type byte: type, int32 length (itself and the body), body.
function tagged(type: string, body: readonly number[]): Uint8Array {
  return Uint8Array.from([type.charCodeAt(0), ...int32(4 + body.length), ...body])
}

// A parameter in text format: a number, bigint or text as its text, NULL as -1.
function param(v: SqlValue): number[] {
  if (v === null) return int32(-1)
  if (typeof v === 'string' || typeof v === 'number' || typeof v === 'bigint') {
    const bytes = encoder.encode(String(v))
    return [...int32(bytes.length), ...bytes]
  }
  throw new Error('the test client binds a number, a bigint, a text or NULL')
}

// The count at the end of a command tag ("INSERT 0 1", "UPDATE 3", "SELECT 2"); null for a tag with none ("BEGIN").
function countOf(tag: string): number | null {
  const m = /(\d+)$/.exec(tag)
  return m === null ? null : Number(m[1])
}

export function pgClient(session: Session): PgClient {
  return {
    async query(config: PgQuery): Promise<PgResult> {
      const sql = encoder.encode(config.text)
      session.send([
        tagged('P', [0, ...sql, 0, ...int16(0)]), // the unnamed statement, the server infers the parameter types
        tagged('B', [0, 0, ...int16(0), ...int16(config.values.length), ...config.values.flatMap(param), ...int16(0)]), // the unnamed portal; all text
        tagged('D', [80, 0]), // the portal: its row description
        tagged('E', [0, ...int32(0)]),
        sync(),
      ])
      let oids: readonly number[] = []
      const rows: PgResult['rows'] = []
      let tag = ''
      let failure: string | undefined
      for (const m of await session.untilReady()) {
        if (m.kind === 'rowDescription') oids = m.columns.map((c) => c.typeOid)
        else if (m.kind === 'dataRow') {
          const cells: SqlOutput[] = []
          const parsers = config.types ?? pgTypes
          m.values.forEach((text, i) => cells.push(text === null ? null : parsers.getTypeParser(oids[i] ?? 0, 'text')(text)))
          rows.push(cells)
        }
        else if (m.kind === 'commandComplete') tag = m.tag
        else if (m.kind === 'error' && failure === undefined) failure = m.message
      }
      if (failure !== undefined) throw new Error(failure)
      return { rows, rowCount: countOf(tag), command: tag.split(' ')[0] ?? '' }
    },
  }
}

