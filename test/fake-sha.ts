// A stand-in for SHA-256 that the rows share, so that no row needs a real hash: 32 bytes that the input decides (a rolling hash
// for each byte, with its own seed). The lock keeps the first 8 bytes of a statement hash, and a row compares equal texts to equal
// hashes and different texts to different ones. Real SHA-256 is checked by the rows that take a host's own (test/pg.test.ts).
export function fakeSha256(bytes: Uint8Array): Uint8Array {
  const out = new Uint8Array(32)
  for (let k = 0; k < out.length; k++) {
    let h = k + 7
    for (const b of bytes) h = (h * 31 + b) % 4294967291
    out[k] = h % 256
  }
  return out
}
