// The Host (src/host.ts) of a browser tab: project files in a Map, a SHA-256 in plain code, no node:* module. The hash is
// synchronous because Host.sha256 is, and crypto.subtle is async. The SQLite door is a parameter (sqlite.ts); the Postgres door is `{ ...host, ...pgliteDoor(db, host) }` (pglite.ts), and a Host without it has no TCP connection.
import type { ByteSocket, Host } from '../../src/host.ts'
import { memoryFiles } from './files.ts'

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

const START = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]

// Every index below is in range by construction (a block has 16 words, the schedule 64, the state 8); `?? 0` only satisfies noUncheckedIndexedAccess.
function at(words: ArrayLike<number>, i: number): number {
  return words[i] ?? 0
}

function rotr(x: number, n: number): number {
  return (x >>> n) | (x << (32 - n))
}

// FIPS 180-4: the message, 0x80, zeros, and the bit length in 64 bits, hashed in blocks of 64 bytes.
export function sha256(bytes: Uint8Array): Uint8Array {
  const n = bytes.length
  const padded = new Uint8Array(Math.ceil((n + 9) / 64) * 64)
  padded.set(bytes)
  padded[n] = 0x80
  const view = new DataView(padded.buffer)
  view.setUint32(padded.length - 8, Math.floor(n / 0x20000000))
  view.setUint32(padded.length - 4, (n << 3) >>> 0)
  const state = new Uint32Array(START)
  const w = new Uint32Array(64)
  for (let block = 0; block < padded.length; block += 64) {
    for (let t = 0; t < 16; t++) w[t] = view.getUint32(block + 4 * t)
    for (let t = 16; t < 64; t++) {
      const w15 = at(w, t - 15)
      const w2 = at(w, t - 2)
      const s0 = rotr(w15, 7) ^ rotr(w15, 18) ^ (w15 >>> 3)
      const s1 = rotr(w2, 17) ^ rotr(w2, 19) ^ (w2 >>> 10)
      w[t] = at(w, t - 16) + s0 + at(w, t - 7) + s1
    }
    let a = at(state, 0)
    let b = at(state, 1)
    let c = at(state, 2)
    let d = at(state, 3)
    let e = at(state, 4)
    let f = at(state, 5)
    let g = at(state, 6)
    let h = at(state, 7)
    for (let t = 0; t < 64; t++) {
      const t1 = (h + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + at(K, t) + at(w, t)) >>> 0
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) >>> 0
      h = g
      g = f
      f = e
      e = (d + t1) >>> 0
      d = c
      c = b
      b = a
      a = (t1 + t2) >>> 0
    }
    const working = new Uint32Array([a, b, c, d, e, f, g, h])
    for (let i = 0; i < 8; i++) state[i] = at(state, i) + at(working, i)
  }
  const out = new Uint8Array(32)
  const outView = new DataView(out.buffer)
  for (let i = 0; i < 8; i++) outView.setUint32(4 * i, at(state, i))
  return out
}

// A Host over files in a Map (files.ts). A tab has no environment. `fillRandom` fills a buffer from the tab's random source
// (random.ts): it is a parameter so that this file builds natively, where the gate builds every file under test/ and src/ and
// a program that reaches crypto.getRandomValues does not link. `openSqlite` is a parameter for the same reason (wasmSqlite in
// sqlite.ts holds the SQLite WASM module): a Host with none gives undefined, and the pull then reports that it has no SQLite.
export function browserHost(files: Map<string, string>, fillRandom: (bytes: Uint8Array<ArrayBuffer>) => void, openSqlite: Host['openSqlite']): Host {
  return {
    ...memoryFiles(files),
    sha256,
    write: () => {},
    openSqlite,
    connect(): Promise<ByteSocket> {
      return Promise.reject(new Error('the browser host has no TCP connection'))
    },
    randomBytes: (n) => {
      const out = new Uint8Array(n)
      fillRandom(out)
      return out
    },
    env: () => undefined,
  }
}
