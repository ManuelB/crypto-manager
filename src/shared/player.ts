import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, hexToBytes } from 'nostr-tools/utils';

/** ID of a player: the first 32 hexadecimal digits of the SHA-256 hash of their public key (its 32 bytes, not the text) */
export const playerId = (publicKey: string): string => bytesToHex(sha256(hexToBytes(publicKey))).slice(0, 32);

/** What players without a name are called, the same in games and in the manager */
export const playerName = (id: string): string => `Player ${id.slice(0, 5)}`;

const GENERATED = /^player\s*[0-9a-f]{5}$/i;
/** Nobody can choose a name that looks like the generated name of someone else. */
export const looksGenerated = (name: string): boolean => GENERATED.test(name);
