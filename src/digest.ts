// What the tools make from the one hash that a Host binds (src/host.ts, sha256): the hex of a text, and HMAC-SHA-256 (RFC 2104).
// A host has no HMAC of its own (the HyperTS system library has no createHmac), so there is one construction, here, for Node and native. Pure.
import { concatBytes, xorBytes } from './bytes.ts'
import type { MapperHost } from './host.ts'

type Hasher = Pick<MapperHost, 'sha256'>

const BLOCK = 64 // the block size of SHA-256, in bytes
const ENCODER = new TextEncoder()

export function toHex(bytes: Uint8Array): string {
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('')
}

// The SHA-256 of the UTF-8 bytes of text, as lower-case hex.
export function sha256Hex(host: Hasher, text: string): string {
  return toHex(host.sha256(ENCODER.encode(text)))
}

// HMAC-SHA-256 of data under key: a key longer than a block is hashed first, a shorter one is padded with zeros.
export function hmacSha256(host: Hasher, key: Uint8Array, data: Uint8Array): Uint8Array {
  const block = new Uint8Array(BLOCK)
  block.set(key.length > BLOCK ? host.sha256(key) : key, 0)
  const inner = xorBytes(block, new Uint8Array(BLOCK).fill(0x36))
  const outer = xorBytes(block, new Uint8Array(BLOCK).fill(0x5c))
  return host.sha256(concatBytes([outer, host.sha256(concatBytes([inner, data]))]))
}
