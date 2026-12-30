/**
 * Key derivation and wrapping. Pure WebCrypto functions without state.
 *
 *   Passkey (PRF) ----HKDF--> locator (Nostr key) + box key (AES-GCM)
 *   Recovery words ---HKDF--> inbox key
 *
 * The inbox key is stored on the relays, wrapped once per passkey. If a passkey is lost, the data
 * can still be read with another passkey or the recovery words.
 */
const encoder = new TextEncoder();
const decoder = new TextDecoder();
/** A fixed value: on a new device, nobody knows before signing in which passkey will be used. */
const SALT = encoder.encode('crypto-manager/v1');

export type Bytes = Uint8Array<ArrayBuffer>;

/** Input for the PRF extension. Must never change, or no passkey will fit any more. */
export const PRF_INPUT: Bytes = encoder.encode('crypto-manager/v1/passkey');

const material = (secret: Bytes) => crypto.subtle.importKey('raw', secret, 'HKDF', false, ['deriveBits', 'deriveKey']);

const params = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: SALT, info: encoder.encode(info) });

export async function deriveBytes(secret: Bytes, info: string): Promise<Bytes> {
  return new Uint8Array(await crypto.subtle.deriveBits(params(info), await material(secret), 256));
}

export async function deriveAesKey(secret: Bytes, info: string): Promise<CryptoKey> {
  return crypto.subtle.deriveKey(params(info), await material(secret), { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
}

/** Result: 12 random bytes, then the encrypted content. */
export async function seal(key: CryptoKey, value: unknown): Promise<Bytes> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const box = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(value)));
  const out = new Uint8Array(iv.length + box.byteLength);
  out.set(iv);
  out.set(new Uint8Array(box), iv.length);
  return out;
}

export async function open<T>(key: CryptoKey, sealed: Bytes): Promise<T> {
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: sealed.subarray(0, 12) }, key, sealed.subarray(12));
  return JSON.parse(decoder.decode(plain));
}

export const toHex = (bytes: Uint8Array): `0x${string}` => `0x${Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('')}`;

export function fromHex(hex: string): Bytes {
  const clean = hex.replace(/^0x/, '');
  return Uint8Array.from({ length: clean.length / 2 }, (_, i) => parseInt(clean.slice(i * 2, i * 2 + 2), 16));
}

export const toBase64 = (bytes: Uint8Array): string => btoa(Array.from(bytes, (b) => String.fromCharCode(b)).join(''));
export const fromBase64 = (text: string): Bytes => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
