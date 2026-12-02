// The Postgres wire messages that the pull needs (protocol version 3), as pure functions over Uint8Array: what the client sends
// (startup, SSLRequest, SASL authentication, an unnamed Parse + Describe + Sync, a simple Query, Terminate) and what the server
// answers, decoded from a byte stream in any split. Pure.

import { concatBytes } from '../../bytes.ts'

const PROTOCOL_VERSION = 196608 // 3.0
const SSL_REQUEST_CODE = 80877103
const ENCODER = new TextEncoder()
const DECODER = new TextDecoder()

// ---- encode

// A message body under construction: big-endian integers, null-terminated texts, raw bytes.
class Writer {
  private buf: Uint8Array
  private len = 0

  constructor(initial = 64) {
    this.buf = new Uint8Array(initial)
  }

  private ensure(extra: number): void {
    const need = this.len + extra
    if (need <= this.buf.length) return
    let cap = this.buf.length
    while (cap < need) cap *= 2
    const next = new Uint8Array(cap)
    next.set(this.buf.subarray(0, this.len), 0)
    this.buf = next
  }

  u8(n: number): this {
    this.ensure(1)
    this.buf[this.len++] = n & 255
    return this
  }

  i16(n: number): this {
    this.ensure(2)
    this.buf[this.len++] = (n >> 8) & 255
    this.buf[this.len++] = n & 255
    return this
  }

  i32(n: number): this {
    this.ensure(4)
    this.buf[this.len++] = (n >> 24) & 255
    this.buf[this.len++] = (n >> 16) & 255
    this.buf[this.len++] = (n >> 8) & 255
    this.buf[this.len++] = n & 255
    return this
  }

  bytes(b: Uint8Array): this {
    this.ensure(b.length)
    this.buf.set(b, this.len)
    this.len += b.length
    return this
  }

  cstr(s: string): this {
    // Worst-case UTF-8 byte length is 3 bytes per UTF-16 code unit, plus 1 NUL terminator.
    this.ensure(s.length * 3 + 1)
    const { written } = ENCODER.encodeInto(s, this.buf.subarray(this.len))
    this.len += written
    this.buf[this.len++] = 0
    return this
  }

  done(): Uint8Array {
    return this.buf.subarray(0, this.len)
  }
}

// A message with a type byte: type, int32 length (itself and the body), body.
function tagged(type: string, body: Writer): Uint8Array {
  const b = body.done()
  const out = new Uint8Array(5 + b.length)
  const size = 4 + b.length
  out[0] = type.charCodeAt(0)
  out[1] = (size >> 24) & 255
  out[2] = (size >> 16) & 255
  out[3] = (size >> 8) & 255
  out[4] = size & 255
  out.set(b, 5)
  return out
}

// A message with no type byte (startup, SSLRequest): int32 length (itself and the body), body.
function untagged(body: Writer): Uint8Array {
  const b = body.done()
  const out = new Uint8Array(4 + b.length)
  const size = 4 + b.length
  out[0] = (size >> 24) & 255
  out[1] = (size >> 16) & 255
  out[2] = (size >> 8) & 255
  out[3] = size & 255
  out.set(b, 4)
  return out
}

export interface StartupParams {
  readonly user: string
  readonly database: string
  readonly applicationName: string
}

export function startupMessage(p: StartupParams): Uint8Array {
  return untagged(new Writer().i32(PROTOCOL_VERSION).cstr('user').cstr(p.user).cstr('database').cstr(p.database).cstr('application_name').cstr(p.applicationName).u8(0))
}

export function sslRequest(): Uint8Array {
  return untagged(new Writer().i32(SSL_REQUEST_CODE))
}

// The first SASL message: the mechanism and the client-first message.
export function saslInitialResponse(mechanism: string, data: Uint8Array): Uint8Array {
  return tagged('p', new Writer().cstr(mechanism).i32(data.length).bytes(data))
}

// A later SASL message: the client-final message.
export function saslResponse(data: Uint8Array): Uint8Array {
  return tagged('p', new Writer().bytes(data))
}

// Parse of the unnamed statement with no parameter types: the server infers them.
export function parseUnnamed(sql: string): Uint8Array {
  return tagged('P', new Writer().cstr('').cstr(sql).i16(0))
}

// Describe of the unnamed statement.
export function describeUnnamed(): Uint8Array {
  return tagged('D', new Writer().u8('S'.charCodeAt(0)).cstr(''))
}

export function sync(): Uint8Array {
  return tagged('S', new Writer())
}

export function query(sql: string): Uint8Array {
  return tagged('Q', new Writer().cstr(sql))
}

export function terminate(): Uint8Array {
  return tagged('X', new Writer())
}

// ---- decode

export interface ColumnDescription {
  readonly name: string
  readonly typeOid: number
  readonly tableOid: number // 0 when the column is not a column of a table
  readonly column: number // the attribute number in that table; 0 when there is none
}

export type BackendMessage =
  | { readonly kind: 'authOk' }
  | { readonly kind: 'authSasl'; readonly mechanisms: readonly string[] }
  | { readonly kind: 'authSaslContinue'; readonly data: Uint8Array } // the server-first message
  | { readonly kind: 'authSaslFinal'; readonly data: Uint8Array } // the server-final message
  | { readonly kind: 'authOther'; readonly code: number } // cleartext, md5, GSS and the rest: the pull speaks none of them
  // position: 1-based character (code point) in the query text, not a UTF-16 offset; sqlstate: the five-character SQLSTATE code
  | { readonly kind: 'error'; readonly message: string; readonly position: number | undefined; readonly sqlstate: string | undefined }
  | { readonly kind: 'parameterDescription'; readonly oids: readonly number[] }
  | { readonly kind: 'rowDescription'; readonly columns: readonly ColumnDescription[] }
  | { readonly kind: 'noData' }
  | { readonly kind: 'dataRow'; readonly values: readonly (string | null)[] } // text format
  | { readonly kind: 'readyForQuery' }
  | { readonly kind: 'commandComplete'; readonly tag: string } // "INSERT 0 1", "UPDATE 3", "SELECT 2": the pull reads none, a client over the session reads the count
  | { readonly kind: 'other'; readonly type: string } // ParseComplete, BindComplete, ParameterStatus, BackendKeyData, NoticeResponse: the pull reads none

// A bounds-checked cursor over one message body: a body that lies about its own sizes is an error, never a wrong value.
class Reader {
  private at = 0
  private readonly view: DataView
  private readonly body: Uint8Array
  private readonly type: string

  constructor(type: string, body: Uint8Array) {
    this.type = type
    this.body = body
    this.view = new DataView(body.buffer, body.byteOffset, body.byteLength)
  }

  private take(n: number): number {
    if (n < 0 || this.at + n > this.body.length) throw new Error('Postgres: the ' + JSON.stringify(this.type) + ' message is shorter than it says')
    const start = this.at
    this.at += n
    return start
  }

  i16(): number {
    return this.view.getInt16(this.take(2))
  }

  i32(): number {
    return this.view.getInt32(this.take(4))
  }

  u32(): number {
    return this.view.getUint32(this.take(4))
  }

  u8(): number {
    return this.view.getUint8(this.take(1))
  }

  bytes(n: number): Uint8Array {
    const start = this.take(n)
    return this.body.subarray(start, start + n)
  }

  rest(): Uint8Array {
    return this.bytes(this.body.length - this.at)
  }

  // A null-terminated text.
  cstr(): string {
    let end = this.at
    while (end < this.body.length && this.body[end] !== 0) end++
    if (end >= this.body.length) throw new Error('Postgres: the ' + JSON.stringify(this.type) + ' message has a text with no end')
    const s = DECODER.decode(this.body.subarray(this.at, end))
    this.at = end + 1
    return s
  }

  done(): boolean {
    return this.at === this.body.length
  }
}

function authentication(r: Reader): BackendMessage {
  const code = r.i32()
  switch (code) {
    case 0: return { kind: 'authOk' }
    case 10: {
      const mechanisms: string[] = []
      for (let m = r.cstr(); m !== ''; m = r.cstr()) mechanisms.push(m)
      return { kind: 'authSasl', mechanisms }
    }
    case 11: return { kind: 'authSaslContinue', data: r.rest() }
    case 12: return { kind: 'authSaslFinal', data: r.rest() }
    default:
      r.rest()
      return { kind: 'authOther', code }
  }
}

// ErrorResponse: fields of a one-byte code and a text, ended by a zero byte. M is the message, P the position, C the SQLSTATE.
function errorResponse(r: Reader): BackendMessage {
  let message = ''
  let position: number | undefined
  let sqlstate: string | undefined
  for (let code = r.u8(); code !== 0; code = r.u8()) {
    const text = r.cstr()
    if (code === 77) message = text // 'M'
    else if (code === 80 && /^\d+$/.test(text)) position = Number(text) // 'P'
    else if (code === 67) sqlstate = text // 'C'
  }
  return { kind: 'error', message, position, sqlstate }
}

function parameterDescription(r: Reader): BackendMessage {
  const oids: number[] = []
  for (let n = r.i16(); n > 0; n--) oids.push(r.u32())
  return { kind: 'parameterDescription', oids }
}

// Per column: name, table oid, attribute number, type oid, then size, modifier and format that the pull does not read.
function rowDescription(r: Reader): BackendMessage {
  const columns: ColumnDescription[] = []
  for (let n = r.i16(); n > 0; n--) {
    const name = r.cstr()
    const tableOid = r.u32()
    const column = r.i16()
    const typeOid = r.u32()
    r.bytes(8)
    columns.push({ name, typeOid, tableOid, column })
  }
  return { kind: 'rowDescription', columns }
}

function dataRow(r: Reader): BackendMessage {
  const values: (string | null)[] = []
  for (let n = r.i16(); n > 0; n--) {
    const size = r.i32()
    values.push(size < 0 ? null : DECODER.decode(r.bytes(size)))
  }
  return { kind: 'dataRow', values }
}

// The transaction status byte (I, T or E) is not read: the pull knows its own transaction state.
function readyForQuery(r: Reader): BackendMessage {
  const status = String.fromCharCode(r.u8())
  if (status !== 'I' && status !== 'T' && status !== 'E') throw new Error('Postgres: ReadyForQuery with the status ' + JSON.stringify(status))
  return { kind: 'readyForQuery' }
}

// CopyInResponse, CopyOutResponse and CopyBothResponse: a COPY in schema.sql. COPY FROM STDIN would wait for data that the pull never sends.
function copyRefused(): never {
  throw new Error('Postgres: the server starts a COPY data stream, which the pull does not speak: take the COPY statement out of schema.sql')
}

function decodeBody(type: string, r: Reader): BackendMessage {
  switch (type) {
    case 'R': return authentication(r)
    case 'E': return errorResponse(r)
    case 't': return parameterDescription(r)
    case 'T': return rowDescription(r)
    case 'n': return { kind: 'noData' }
    case 'D': return dataRow(r)
    case 'Z': return readyForQuery(r)
    case 'C': return { kind: 'commandComplete', tag: r.cstr() }
    case 'G': case 'H': case 'W': return copyRefused()
    default: return { kind: 'other', type }
  }
}

// One message of the given type byte and body. A body longer than what its type reads is an error too.
function decode(type: string, body: Uint8Array): BackendMessage {
  const r = new Reader(type, body)
  const m = decodeBody(type, r)
  if (m.kind !== 'other' && !r.done()) throw new Error('Postgres: the ' + JSON.stringify(type) + ' message is longer than it says')
  return m
}

// The largest message that Postgres sends (its own limit for one allocation, 1 GiB - 1): a length over it is a wrong stream, and
// waiting for its bytes would fill the memory.
const MAX_MESSAGE = 0x3fffffff

// The length of the message that starts at `at` (the bytes after its type byte, itself included).
function sizeAt(view: DataView, at: number): number {
  const size = view.getInt32(at + 1)
  if (size < 4) throw new Error('Postgres: a message of length ' + String(size))
  if (size > MAX_MESSAGE) throw new Error('Postgres: a message of length ' + String(size) + ' is over the limit of ' + String(MAX_MESSAGE))
  return size
}

// The complete messages of buf, and the bytes of the message that is not complete yet (the caller adds the next chunk to them).
export function readMessages(buf: Uint8Array): { readonly messages: readonly BackendMessage[]; readonly rest: Uint8Array } {
  const messages: BackendMessage[] = []
  const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength)
  let at = 0
  while (buf.length - at >= 5) {
    const size = sizeAt(view, at)
    if (buf.length - at < 1 + size) break
    messages.push(decode(String.fromCharCode(buf[at] ?? 0), buf.subarray(at + 5, at + 1 + size)))
    at += 1 + size
  }
  return { messages, rest: buf.subarray(at) }
}

// The messages of a byte stream that arrives in chunks of any size. The chunks of an unfinished message wait in a list, and are
// joined once, when the message is complete: a large message is not copied again for each chunk.
export class MessageStream {
  private parts: Uint8Array[] = []
  private buffered = 0
  private need = 5 // the bytes that the waiting message needs: its header, then the whole message

  // The messages that this chunk completes.
  push(chunk: Uint8Array): readonly BackendMessage[] {
    this.parts.push(chunk)
    this.buffered += chunk.length
    if (this.buffered < this.need) return []
    const read = readMessages(concatBytes(this.parts))
    this.parts = read.rest.length === 0 ? [] : [read.rest]
    this.buffered = read.rest.length
    this.need = read.rest.length < 5 ? 5 : 1 + sizeAt(new DataView(read.rest.buffer, read.rest.byteOffset, read.rest.byteLength), 0)
    return read.messages
  }
}
