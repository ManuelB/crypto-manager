import { generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { bytesToHex, hexToBytes } from 'nostr-tools/utils';
import { playerId, playerName } from '../shared/player';
import { forget, recall, remember } from './storage';

const SECRET = /^[0-9a-f]{64}$/;
const MAX_PLAYERS = 8;

export interface Best {
  points: number;
  at: number;
  /** Missing in entries published before there was one key pair per player */
  seconds?: number;
  details?: Record<string, number>;
}

export interface Player {
  /** Secret key, hexadecimal */
  key: string;
  /** Pseudonym, or empty */
  name: string;
  /** What is on the public leaderboards, by slot */
  best: Record<string, Best>;
}

interface Stored {
  /** Statistics are allowed, so the first key pair is needed even without entries. */
  stats: boolean;
  /** Wants to stay off the leaderboard */
  left: boolean;
  players: Player[];
}

/**
 * The key pairs of the players in this browser, one storage per game, see docs/adr/0011-player-keys.md.
 * The first player also signs the statistics. Further ones only exist where several people play at one device.
 * Always read from storage, because the game can be open in several tabs.
 */
export class Players {
  private readonly key: string;
  private readonly oldKey: string;

  constructor(app: string) {
    this.key = `cm:${app}:keys`;
    this.oldKey = `cm:${app}:players`;
  }

  read(): Stored {
    const stored = recall<Stored>(this.key);
    if (stored && Array.isArray(stored.players) && stored.players.every((p) => SECRET.test(p.key))) return stored;
    // Every pseudonym used to have a key pair of its own. They are kept, so their entries can still be withdrawn.
    const old = Object.values(recall<Record<string, Omit<Player, 'name'>>>(this.oldKey) ?? {}).filter((p) => SECRET.test(p.key));
    return { stats: false, left: false, players: old.map(({ key, best }) => ({ key, name: '', best })) };
  }

  write(stored: Stored): void {
    forget(this.oldKey);
    remember(this.key, stored);
  }

  /** Writes only what is still needed: without entries and without statistics, no key pair. */
  writeRest(stored: Stored): void {
    if (stored.players.some(hasEntries)) return this.write(stored);
    const rest = { ...stored, players: stored.stats ? stored.players.slice(0, 1) : [] };
    if (rest.players.length > 0 || rest.left) return this.write(rest);
    forget(this.oldKey);
    forget(this.key);
  }

  /** The secret key that signs the statistics, and whether it was there before */
  allowStats(): { secret: Uint8Array; known: boolean } {
    const stored = this.read();
    const known = stored.players.length > 0;
    const { key } = playerAt(stored, 0);
    this.write({ ...stored, stats: true });
    return { secret: hexToBytes(key), known };
  }

  /** Deletes the key pairs, unless they are still needed to withdraw entries from the leaderboard. */
  forbidStats(): void {
    const stored = this.read();
    this.writeRest({ ...stored, stats: false });
  }
}

const hasEntries = (player: Player): boolean => Object.keys(player.best).length > 0;

/** Player number 0, 1, … at this device. A key pair is made when it is needed for the first time. */
export function playerAt(stored: Stored, number: number): Player {
  if (!Number.isInteger(number) || number < 0 || number >= MAX_PLAYERS) throw new Error(`player: 0 to ${MAX_PLAYERS - 1}`);
  while (stored.players.length <= number) stored.players.push({ key: bytesToHex(generateSecretKey()), name: '', best: {} });
  return stored.players[number]!;
}

export const publicKeyOfPlayer = (player: Player): string => getPublicKey(hexToBytes(player.key));
export const displayName = (player: Player): string => player.name || playerName(playerId(publicKeyOfPlayer(player)));
