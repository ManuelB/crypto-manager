import type { Event } from 'nostr-tools/pure';
import { connectionsTo, type Connections } from '../shared/connections';
import { forget, recall, remember } from './storage';

/** How long a relay may take to accept a packet */
const ANSWER_MS = 15_000;
/** Relays limit how many events an address may send per second, and a whole class can share one address. */
const PAUSE_MS = 250;
const RETRY_MS = [3_000, 10_000, 30_000, 60_000];
/**
 * What could not be sent for a week is deleted. The manager only reads the last seven days again, so anything later
 * could go unnoticed, and nobody's voice should lie around in a browser for long.
 */
const KEEP_S = 7 * 86_400;
const MAX_WAITING = 5;
const PACKETS = 'packets';

interface Packet {
  /** Number in the database, given when it is stored */
  n?: number;
  /** ID of the feedback it belongs to */
  id: string;
  event: Event;
}

/**
 * Takes feedback to the relays, one packet after the other. It counts as delivered when all its packets have been
 * accepted. Until then the sealed packets stay in IndexedDB, because recordings are too large for localStorage, and
 * what is missing is sent again, also on the next visit.
 */
export class FeedbackOutbox {
  private readonly connections: Connections;
  private queue: Packet[] = [];
  private readonly news = new Map<string, (delivered: boolean) => void>();
  private running = false;
  private adding = 0;
  /** Counts how often everything has been discarded. */
  private round = 0;
  private wake = () => {};

  /** `key` is set in localStorage while something is waiting. Without it, the database is never opened. */
  constructor(relays: readonly string[], private readonly key: string) {
    this.connections = connectionsTo(relays);
  }

  /** Resolves with true when everything has been accepted, or with false as soon as it is clear that it will take longer. */
  async add(id: string, events: Event[]): Promise<boolean> {
    const { round } = this;
    const packets: Packet[] = events.map((event) => ({ id, event }));
    this.adding++;
    const waiting = [...new Set(this.queue.map((p) => p.id))];
    if (waiting.length >= MAX_WAITING) await this.remove(this.queue.filter((p) => p.id === waiting[0]));
    remember(this.key, true);
    await this.write((store) => packets.forEach((p) => { store.add(p).onsuccess = (e) => { p.n = (e.target as IDBRequest<number>).result; }; }));
    this.adding--;
    if (round !== this.round) {
      await this.discard(); // withdrawn while it was being stored
      return false;
    }
    const delivered = new Promise<boolean>((done) => this.news.set(id, done));
    this.queue.push(...packets);
    this.wake();
    void this.run();
    return delivered;
  }

  /** Goes on with what an earlier visit has left behind. */
  async resume(): Promise<void> {
    if (!recall(this.key)) return;
    const { round } = this;
    const stored = await this.write((store) => store.getAll() as IDBRequest<Packet[]>) ?? [];
    if (round !== this.round) return;
    const old = Date.now() / 1000 - KEEP_S;
    const present = new Set(this.queue.map((p) => p.event.id));
    this.queue.push(...stored.filter((p) => p.event.created_at >= old && !present.has(p.event.id)));
    await this.remove(stored.filter((p) => p.event.created_at < old));
    void this.run();
  }

  /** Forgets what has not been delivered. */
  async discard(): Promise<void> {
    this.round++;
    this.connections.drop(this.queue.map((p) => p.event.id));
    this.queue = [];
    this.postpone();
    this.wake();
    if (!recall(this.key)) return;
    forget(this.key);
    await new Promise<void>((done) => {
      try {
        const request = indexedDB.deleteDatabase(this.key);
        request.onsuccess = request.onerror = request.onblocked = () => done();
      } catch {
        done(); // no database, nothing to delete
      }
    });
  }

  private async run(): Promise<void> {
    if (this.running) return;
    this.running = true;
    let failures = 0;
    for (let packet = this.queue[0]; packet; packet = this.queue[0]) {
      // Only a hint for the player. Browsers can be wrong about it, so the relays are tried anyway.
      if (navigator.onLine === false) this.postpone();
      if (await this.accepted(packet.event)) {
        failures = 0;
        await this.remove([packet]);
        if (!this.queue.some((p) => p.id === packet!.id)) this.tell(packet.id, true);
        await this.sleep(PAUSE_MS);
      } else if (this.queue[0] === packet) {
        this.postpone();
        // A packet that nobody takes must not hold up the others.
        if (navigator.onLine !== false) this.queue.push(this.queue.shift()!);
        await this.sleep(RETRY_MS[Math.min(failures++, RETRY_MS.length - 1)]!);
      }
    }
    this.running = false;
  }

  private accepted(event: Event): Promise<boolean> {
    return new Promise((done) => {
      this.connections.send(event, () => done(true));
      setTimeout(() => done(false), ANSWER_MS);
    });
  }

  /** Ends early when there is something new to do. */
  private sleep(ms: number): Promise<void> {
    return new Promise((done) => {
      const end = () => {
        clearTimeout(timer);
        globalThis.removeEventListener?.('online', end);
        done();
      };
      const timer = setTimeout(end, ms);
      globalThis.addEventListener?.('online', end);
      this.wake = end;
    });
  }

  /** Tells everyone who is still waiting for an answer that it will take longer. */
  private postpone(): void {
    for (const id of [...this.news.keys()]) this.tell(id, false);
  }

  private tell(id: string, delivered: boolean): void {
    this.news.get(id)?.(delivered);
    this.news.delete(id);
  }

  private async remove(packets: Packet[]): Promise<void> {
    this.queue = this.queue.filter((p) => !packets.includes(p));
    if (!recall(this.key)) return;
    await this.write((store) => packets.forEach((p) => { if (p.n !== undefined) store.delete(p.n); }));
    if (this.queue.length === 0 && this.adding === 0) forget(this.key);
  }

  /** Without a database, for example in some private windows, feedback only waits as long as the page is open. */
  private async write<T>(action: (store: IDBObjectStore) => IDBRequest<T> | void): Promise<T | undefined> {
    try {
      const db = await new Promise<IDBDatabase>((done, fail) => {
        const request = indexedDB.open(this.key, 1);
        request.onupgradeneeded = () => { request.result.createObjectStore(PACKETS, { keyPath: 'n', autoIncrement: true }); };
        request.onsuccess = () => done(request.result);
        request.onerror = () => fail(request.error);
      });
      try {
        const transaction = db.transaction(PACKETS, 'readwrite');
        const request = action(transaction.objectStore(PACKETS));
        await new Promise<void>((done, fail) => {
          transaction.oncomplete = () => done();
          transaction.onabort = () => fail(transaction.error);
        });
        return request?.result;
      } finally {
        db.close();
      }
    } catch {
      return undefined;
    }
  }
}
