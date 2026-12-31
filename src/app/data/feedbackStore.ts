import { openDB, type DBSchema, type IDBPDatabase } from 'idb';
import type { Event } from 'nostr-tools/pure';
import { isHead, joinRecording, type Recording } from '../../shared/feedback';
import { openPacket } from '../../shared/packet';
import { RETENTION_DAYS, type Batch } from '../../shared/protocol';
import type { Session } from '../identity/identity';
import { open, seal, type Bytes } from '../identity/keys';
import type { Entry } from './store';

/** Two hundred packets are about 28 recordings of 90 seconds. All recordings together take up at most 280 MB. */
const MAX_PER_PLAYER = 200;
const MAX_PARTS_IN_ALL = 5000;
const DAY_S = 86_400;

interface Schema extends DBSchema {
  entries: { key: string; value: { id: string; at: number; box: Bytes }; indexes: { at: number } };
  /** As delivered by the relay. Only read when somebody wants to listen. */
  raw: { key: string; value: { id: string; at: number; raw: Event }; indexes: { at: number } };
}

/**
 * Feedback, apart from the statistics: recordings are large and only needed one at a time, they must not get into the
 * archives, and they are deleted as soon as the relays may delete them too, as the players have been told.
 */
export class FeedbackStore {
  private constructor(
    private readonly db: IDBPDatabase<Schema>,
    private readonly session: Session,
    private readonly box: CryptoKey,
    private readonly known: Map<string, Entry>,
  ) {}

  static async open(session: Session, box: CryptoKey): Promise<FeedbackStore> {
    const db = await openDB<Schema>(`crypto-manager-${session.publicKey.slice(0, 16)}-feedback`, 1, {
      upgrade: (d) => {
        for (const name of ['entries', 'raw'] as const) d.createObjectStore(name, { keyPath: 'id' }).createIndex('at', 'at');
      },
    });
    const old = db.transaction(['entries', 'raw'], 'readwrite');
    await Promise.all([...(['entries', 'raw'] as const).map(async (name) => {
      for (const id of await old.objectStore(name).index('at').getAllKeys(IDBKeyRange.upperBound(expired()))) void old.objectStore(name).delete(id);
    }), old.done]);
    const rows = await db.getAllFromIndex('entries', 'at');
    const entries = await Promise.all(rows.map(async ({ id, at, box: sealed }): Promise<Entry> => ({ id, at, batch: await open<Batch>(box, sealed) })));
    return new FeedbackStore(db, session, box, new Map(entries.map((e) => [e.id, e])));
  }

  close(): void {
    this.db.close();
  }

  async entries(): Promise<Entry[]> {
    return [...this.known.values()].filter((e) => e.at > expired());
  }

  async ids(): Promise<[string, number][]> {
    return [...this.known.values()].map((e) => [e.id, e.at]);
  }

  /** Adds packets that have been opened. Returns the new ones, without the sound. */
  async add(items: { raw: Event; batch: Batch }[]): Promise<Entry[]> {
    const added: { raw: Event; entry: Entry }[] = [];
    for (const { raw, batch } of items) {
      const { fb } = batch;
      if (!fb || this.known.has(raw.id) || raw.created_at <= expired() || !this.hasRoom(batch)) continue;
      const entry = { id: raw.id, at: raw.created_at, batch: isHead(fb) ? batch : { ...batch, fb: { ...fb, data: '' } } };
      this.known.set(raw.id, entry); // at once, because several relays deliver at the same time
      added.push({ raw, entry });
    }
    const rows = await Promise.all(added.map(async ({ raw, entry: { id, at, batch } }) => ({ raw: { id, at, raw }, entry: { id, at, box: await seal(this.box, batch) } })));
    const writing = this.db.transaction(['entries', 'raw'], 'readwrite');
    await Promise.all([...rows.flatMap((r) => [writing.objectStore('entries').put(r.entry), writing.objectStore('raw').put(r.raw)]), writing.done]);
    return added.map(({ entry }) => entry);
  }

  /** Nobody can fill the storage alone. A text is small and still gets in when there is no room for more recordings. */
  private hasRoom({ p, app, fb }: Batch): boolean {
    let same = 0;
    let parts = 0;
    for (const { batch } of this.known.values()) {
      if (batch.p === p && batch.app === app) same++;
      if (!isHead(batch.fb!)) parts++;
    }
    return same < MAX_PER_PLAYER && (isHead(fb!) || parts < MAX_PARTS_IN_ALL);
  }

  async recording(audio: Recording, packets: readonly (string | undefined)[]): Promise<Blob | null> {
    const parts = await Promise.all(packets.map(async (id) => {
      const row = id && await this.db.get('raw', id);
      const fb = row && openPacket(row.raw, this.session.inboxKey, this.session.publicKey)?.fb;
      return fb && !isHead(fb) ? fb.data : undefined;
    }));
    const bytes = joinRecording(audio, parts);
    return bytes && new Blob([bytes], { type: audio.type });
  }
}

const expired = () => Date.now() / 1000 - RETENTION_DAYS * DAY_S;
