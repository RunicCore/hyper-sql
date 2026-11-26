// The one door of the tools to the outside. Tool code is pure: it reaches files, hashes, output and SQLite only through a
// Host, so it builds under HyperTS strict and runs under Node. Only the Node entry files (bin/) bind a Host to node:*.
import type { SqliteHandle } from './runtime/types.ts'

// The DatabaseSync shape that the pull uses.
export interface SqliteDatabase extends SqliteHandle {
  exec(sql: string): void
  close(): void
}

export interface DirEntry {
  readonly name: string
  readonly directory: boolean
}

// What the mapper loop needs from the host.
export interface MapperHost {
  // The text of a file, or undefined when the file does not exist.
  readText(path: string): string | undefined
  // The SHA-256 of bytes (32 bytes). The only hash that a host binds: the hex of a text and HMAC are made from it (digest.ts).
  sha256(bytes: Uint8Array): Uint8Array
  // One complete output chunk (a whole protocol frame).
  write(bytes: Uint8Array): void
}

// A TCP connection as bytes. The Postgres session sends SSLRequest on it, reads the server's one byte, and calls startTls to
// continue over TLS on the same connection.
export interface ByteSocket {
  // The next bytes that arrive, or undefined once the other side has closed. Rejects with the connection's error.
  read(): Promise<Uint8Array | undefined>
  write(bytes: Uint8Array): void
  close(): void
  // TLS handshake over this connection. `verify` checks the certificate against serverName; false accepts any certificate.
  // Rejects when plain bytes that nobody has read are queued: they would pass for TLS data.
  startTls(serverName: string, verify: boolean): Promise<void>
}

export interface Host extends MapperHost {
  // Writes the whole file, replacing it.
  writeText(path: string, text: string): void
  // Deletes the file; nothing happens when it does not exist.
  remove(path: string): void
  // The entries of a folder (no `.` or `..`), in no fixed order; none when the folder does not exist.
  list(dir: string): readonly DirEntry[]
  // A database at a file path, or `:memory:`. Undefined when this host has no SQLite (the pull then reports it, and the rows that need one are skipped).
  openSqlite(path: string): SqliteDatabase | undefined
  // A TCP connection to host:port (plain; ByteSocket.startTls adds TLS). Rejects when the connection cannot be made.
  connect(host: string, port: number): Promise<ByteSocket>
  // n bytes from the system's random source, for the SCRAM nonce.
  randomBytes(n: number): Uint8Array
  // An environment variable, or undefined when it is not set.
  env(name: string): string | undefined
}
