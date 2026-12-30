import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import { decrypt, getConversationKey } from 'nostr-tools/nip44';
import type { Event } from 'nostr-tools/pure';
import { cleanBatch, TRACK_KIND, type Batch } from '../../shared/protocol';
import { deriveAesKey, open, seal, type Bytes } from '../identity/keys';
import type { Session } from '../identity/identity';
import { fetchAll, type RelayReport } from './relays';

export interface Entry {
  id: string;
  /** Time of the packet, Unix seconds */
  at: number;
  batch: Batch;
}

interface Row {
  id: string;
  at: number;
  /** As delivered by the relay, that is encrypted and signed. The archive is made from this. */
  raw: Event;
  /** The content, encrypted again with AES. Opening it is much faster than with NIP-44. */
  box: Bytes;
}

interface Schema extends DBSchema {
  packets: { key: string; value: Row; indexes: { at: number } };
}

const OVERLAP_S = 7 * 86_400;
const DAY_S = 86_400;

/** All packets received for this key. Nothing is stored unencrypted. */
export class Store {
  private constructor(
    private readonly db: IDBPDatabase<Schema>,
    private readonly session: Session,
    private readonly box: CryptoKey,
  ) {}

  static async open(session: Session): Promise<Store> {
    const db = await openDB<Schema>(`crypto-manager-${session.publicKey.slice(0, 16)}`, 1, {
      upgrade: (d) => { d.createObjectStore('packets', { keyPath: 'id' }).createIndex('at', 'at'); },
    });
    return new Store(db, session, await deriveAesKey(session.inboxKey, 'cache'));
  }

  close(): void {
    this.db.close();
  }

  async entries(): Promise<Entry[]> {
    const rows = await this.db.getAllFromIndex('packets', 'at');
    return Promise.all(rows.map(async ({ id, at, box }) => ({ id, at, batch: await open<Batch>(this.box, box) })));
  }

  async rawBetween(from: number, to: number): Promise<Event[]> {
    const rows = await this.db.getAllFromIndex('packets', 'at', IDBKeyRange.bound(from, to, false, true));
    return rows.map((r) => r.raw);
  }

  /** Fetches news from the relays. The last seven days are always read again, in case packets arrived late. */
  async sync(relays: string[], full = false): Promise<RelayReport[]> {
    const rows = await this.db.getAllFromIndex('packets', 'at');
    const known = new Map(rows.map((r) => [r.id, r.at]));
    const newest = rows.at(-1);
    const since = newest && !full ? { since: newest.at - OVERLAP_S } : {};
    return fetchAll(relays, { kinds: [TRACK_KIND], '#p': [this.session.publicKey], ...since }, known, async (events) => {
      await this.add(events);
    });
  }

  /** Adds packets whose signature has been verified. Unreadable ones are skipped. Returns the number of new packets. */
  async add(events: Event[]): Promise<number> {
    const present = new Set(await this.db.getAllKeys('packets'));
    const fresh = [...new Map(events.map((e) => [e.id, e])).values()].filter((e) => !present.has(e.id));
    const rows = (await Promise.all(fresh.map(async (raw): Promise<Row | null> => {
      const batch = this.read(raw);
      return batch && { id: raw.id, at: raw.created_at, raw, box: await seal(this.box, batch) };
    }))).filter((r) => r !== null);
    const { store, done } = this.db.transaction('packets', 'readwrite');
    await Promise.all([...rows.map((r) => store.put(r)), done]);
    return rows.length;
  }

  private read(event: Event): Batch | null {
    try {
      // Packets from the future would distort next month's contest.
      if (event.created_at > Date.now() / 1000 + 600) return null;
      const batch = cleanBatch(JSON.parse(decrypt(event.content, getConversationKey(this.session.inboxKey, event.pubkey))));
      if (!batch) return null;
      // The time inside must match the time of the packet, otherwise the packet's time counts.
      for (const e of batch.ev) if (e.t > event.created_at + 60 || e.t < event.created_at - DAY_S) e.t = event.created_at;
      return batch;
    } catch {
      return null;
    }
  }
}
