// The random source of a browser tab, for browserHost (host.ts). crypto.getRandomValues takes at most 65536 bytes a call.
export function fillRandom(bytes: Uint8Array<ArrayBuffer>): void {
  for (let from = 0; from < bytes.length; from += 65536) globalThis.crypto.getRandomValues(bytes.subarray(from, from + 65536))
}
