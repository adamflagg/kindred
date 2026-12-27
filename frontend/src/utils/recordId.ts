const ALPHABET = 'abcdefghijklmnopqrstuvwxyz0123456789'

/** A PocketBase record id made up front, so other rows in the same batch can point at the record. */
export function newRecordId(): string {
  return Array.from(
    crypto.getRandomValues(new Uint8Array(15)),
    (byte) => ALPHABET[byte % ALPHABET.length]
  ).join('')
}
