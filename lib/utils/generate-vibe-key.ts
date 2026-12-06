/**
 * Generates a 10-character alphanumeric Vibe Key
 * Used for account recovery across devices
 * Case-insensitive friendly characters (no 0/O, 1/I/L confusion)
 */
const CHARACTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

export function generateVibeKey(): string {
  const unbiasedLimit = Math.floor(256 / CHARACTERS.length) * CHARACTERS.length
  const key: string[] = []

  while (key.length < 10) {
    const bytes = new Uint8Array(16)
    crypto.getRandomValues(bytes)
    for (const byte of bytes) {
      if (byte >= unbiasedLimit) continue
      key.push(CHARACTERS[byte % CHARACTERS.length])
      if (key.length === 10) break
    }
  }

  return key.join('')
}

/**
 * Normalizes a vibe key for comparison (uppercase, trim)
 */
export function normalizeVibeKey(key: string): string {
  return key.toUpperCase().trim()
}
