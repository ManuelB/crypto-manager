import { decode } from 'nostr-tools/nip19';

/** Reads the owner's public key, as npub… or hexadecimal. */
export function publicKeyOf(key: string): string {
  if (/^[0-9a-f]{64}$/.test(key)) return key;
  if (key.startsWith('npub1')) {
    const decoded = decode(key);
    if (decoded.type === 'npub') return decoded.data;
  }
  throw new Error('adminKey: public key from Crypto Manager expected (npub…)');
}
