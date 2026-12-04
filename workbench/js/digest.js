// SHA-256 as lowercase hex. Uses Web Crypto in browsers (localhost counts as a
// secure context) and falls back to Node's built-in implementation in tests.
export async function sha256Hex(text) {
  let subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) {
    const nodeCrypto = await import('node:crypto');
    subtle = nodeCrypto.webcrypto.subtle;
  }
  const bytes = new TextEncoder().encode(text);
  const buffer = await subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, '0')).join('');
}
