// The Node binding of the Host (src/host.ts) to node:*. The entry files and the Node test runner share it. SQLite is
// loaded at the first openSqlite, so a run that never opens one (the mapper loop) never loads node:sqlite.
import { createHash, randomBytes } from 'node:crypto'
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { connect as netConnect, isIP } from 'node:net'
import { connect as tlsConnect } from 'node:tls'

function missing(e) {
  return e.code === 'ENOENT' || e.code === 'ENOTDIR'
}

// A ByteSocket (src/host.ts) over a node:net socket. The listeners of the socket in use feed one queue, which read() drains.
function byteSocket(raw) {
  const queue = []
  let socket = raw
  let wake
  let failure
  let closed = false
  const notify = () => { const w = wake; wake = undefined; if (w !== undefined) w() }
  // Feeds the queue from `s`; the returned function stops it (the plain socket stops when TLS takes it over).
  const listen = (s) => {
    const onData = (chunk) => { queue.push(new Uint8Array(chunk)); notify() }
    const onError = (e) => { failure ??= e; notify() }
    const onClose = () => { closed = true; notify() }
    s.on('data', onData).on('error', onError).on('close', onClose)
    return () => { s.off('data', onData).off('error', onError).off('close', onClose) }
  }
  let stop = listen(raw)
  return {
    async read() {
      for (;;) {
        const chunk = queue.shift()
        if (chunk !== undefined) return chunk
        if (failure !== undefined) throw failure
        if (closed) return undefined
        await new Promise((resolve) => { wake = resolve })
      }
    },
    write: (bytes) => { socket.write(bytes) },
    close: () => { socket.end() },
    startTls: (serverName, verify) => new Promise((resolve, reject) => {
      // Bytes that came in plain before the handshake would be read as if TLS had carried them (CVE-2021-23222): a refusal.
      if (queue.length > 0) { reject(new Error('plain bytes arrived before the TLS handshake')); return }
      stop()
      // An IP address is no SNI name (RFC 6066); the certificate check still compares it, through `host`.
      const secure = tlsConnect({ socket, host: serverName, servername: isIP(serverName) === 0 ? serverName : undefined, rejectUnauthorized: verify })
      secure.once('secureConnect', resolve)
      secure.once('error', reject)
      socket = secure
      stop = listen(secure)
    }),
  }
}

export const nodeHost = {
  readText(path) {
    try {
      return readFileSync(path, 'utf8')
    } catch (e) {
      if (missing(e)) return undefined
      throw e
    }
  },
  sha256: (bytes) => createHash('sha256').update(bytes).digest(),
  write: (bytes) => { process.stdout.write(bytes) },
  writeText: (path, text) => { writeFileSync(path, text) },
  remove: (path) => { rmSync(path, { force: true }) },
  list(dir) {
    try {
      return readdirSync(dir, { withFileTypes: true }).map((e) => ({ name: e.name, directory: e.isDirectory() }))
    } catch (e) {
      if (missing(e)) return []
      throw e
    }
  },
  openSqlite: (path) => new (process.getBuiltinModule('node:sqlite').DatabaseSync)(path),
  connect: (host, port) => new Promise((resolve, reject) => {
    const raw = netConnect({ host, port })
    raw.once('error', reject)
    raw.once('connect', () => { raw.off('error', reject); resolve(byteSocket(raw)) })
  }),
  randomBytes: (n) => new Uint8Array(randomBytes(n)),
  env: (name) => process.env[name],
}
