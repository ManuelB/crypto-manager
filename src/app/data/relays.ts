import type { AbstractRelay } from 'nostr-tools/abstract-relay';
import type { Filter } from 'nostr-tools/filter';
import { SimplePool } from 'nostr-tools/pool';
import type { Event } from 'nostr-tools/pure';
import { inOrder, isLimited, nextTry, refused, works } from '../../shared/relayList';

const PAGE = 500;
const MAX_PAGES = 200;
const TIMEOUT_MS = 8_000;
const PAGE_TIMEOUT_MS = 20_000;
const STABLE_MS = 60_000;

// The ping notices connections that died without a word, for example while the computer was asleep.
const pool = new SimplePool({ enablePing: true });
pool.onRelayConnectionFailure = refused;

export class RelayError extends Error {}

/** Publishes to as many relays as listed. If one refuses, the next one gets the event. Only fails if not a single one accepts it. */
export async function publish(relays: string[], event: Event): Promise<void> {
  const next = inOrder(relays)[Symbol.iterator]();
  const accepted = await Promise.all(relays.map(async () => {
    for (let relay = next.next(); !relay.done; relay = next.next()) {
      try {
        await pool.publish([relay.value], event, { maxWait: TIMEOUT_MS })[0];
        return true;
      } catch (error) {
        if (isLimited(error)) refused(relay.value);
      }
    }
    return false;
  }));
  if (!accepted.includes(true)) {
    throw new RelayError('No relay accepted the data. Check your internet connection and the relays in the settings.');
  }
}

/** The latest version of a replaceable event across the relays in use. */
export async function fetchLatest(relays: string[], filter: Filter): Promise<Event | null> {
  const events = await pool.querySync(inOrder(relays).slice(0, relays.length), filter, { maxWait: TIMEOUT_MS });
  return events.reduce<Event | null>((newest, e) => (newest && newest.created_at >= e.created_at ? newest : e), null);
}

export interface RelayReport {
  relay: string;
  count: number;
  error?: string;
}

/**
 * Reads all matching events, page by page from new to old on each relay, and verifies their signatures. The spare
 * relays are read as well, because games may have used them while another one refused.
 *
 * `known` holds id and time of all events we already have, and grows along the way. Known events are not verified
 * again: with four relays holding the same data, that saves three quarters of the computing time.
 */
export async function fetchAll(
  relays: string[], filter: Filter, known: Map<string, number>, onEvents: (events: Event[]) => Promise<void>,
): Promise<RelayReport[]> {
  return Promise.all(inOrder(relays).map(async (relay) => {
    const seen = new Set<string>();
    let connected = false;
    try {
      const connection = await pool.ensureRelay(relay, { connectionTimeout: TIMEOUT_MS });
      connected = true;
      let until: number | undefined;
      for (let page = 0; page < MAX_PAGES; page++) {
        const { ids, fresh } = await readPage(connection, { ...filter, limit: PAGE, ...(until ? { until } : {}) }, known);
        if (fresh.length > 0) await onEvents(fresh);
        const next = ids.filter((id) => !seen.has(id) && known.has(id));
        if (next.length === 0) break;
        next.forEach((id) => seen.add(id));
        // `until` includes that second; otherwise simultaneous events at the page boundary would be lost.
        until = next.reduce((oldest, id) => Math.min(oldest, known.get(id)!), Infinity);
      }
      return { relay, count: seen.size };
    } catch (error) {
      if (!connected || isLimited(error)) refused(relay);
      return { relay, count: seen.size, error: error instanceof Error ? error.message : String(error) };
    }
  }));
}

interface Followed {
  onEvent(event: Event): void;
  /** Number of relays that push new events right now */
  onStatus(connected: number): void;
  /** A relay is ready. It only pushes what arrives from now on, so everything before that has to be fetched. */
  onConnected(): void;
}

/**
 * Keeps as many subscriptions open as there are relays listed, so events arrive the moment they are sent. If a relay
 * refuses or the connection is lost, the next one takes its place. The library verifies the signatures. Returns a
 * function that ends it all.
 */
export function follow(relays: string[], filter: Filter, { onEvent, onStatus, onConnected }: Followed): () => void {
  const inUse = new Set<string>();
  const connected = new Set<string>();
  const open = new Set<{ close(): void }>();
  let ended = false;

  async function keep(): Promise<void> {
    while (!ended) {
      const relay = inOrder(relays).find((r) => !inUse.has(r));
      if (!relay) {
        await new Promise((done) => setTimeout(done, nextTry(relays, inUse)));
        continue;
      }
      inUse.add(relay);
      let since = Infinity;
      try {
        const connection = await pool.ensureRelay(relay, { connectionTimeout: TIMEOUT_MS });
        if (ended) return;
        await new Promise<void>((resolve) => {
          const deadline = Date.now() + PAGE_TIMEOUT_MS;
          // The limit only applies to stored events. There is no `since`: packets sent late carry an old date.
          const subscription = connection.subscribe([{ ...filter, limit: 1 }], {
            eoseTimeout: PAGE_TIMEOUT_MS,
            onevent: (event) => { if (!ended) onEvent(event); },
            oneose() {
              if (Date.now() >= deadline) return subscription.close(); // no answer, the library only ran out of time
              since = Date.now();
              connected.add(relay);
              onStatus(connected.size);
              onConnected();
            },
            onclose() {
              open.delete(subscription);
              resolve();
            },
          });
          open.add(subscription);
        });
      } catch {
        // Not reachable. The next relay follows.
      }
      if (ended) return;
      if (connected.delete(relay)) onStatus(connected.size);
      inUse.delete(relay);
      if (Date.now() - since > STABLE_MS) works(relay);
      refused(relay);
    }
  }
  relays.forEach(() => void keep());

  return () => {
    ended = true;
    open.forEach((subscription) => subscription.close());
  };
}

function readPage(relay: AbstractRelay, filter: Filter, known: Map<string, number>): Promise<{ ids: string[]; fresh: Event[] }> {
  return new Promise((resolve, reject) => {
    const ids: string[] = [];
    const fresh: Event[] = [];
    const deadline = Date.now() + PAGE_TIMEOUT_MS;
    let done = false;
    const subscription = relay.subscribe([filter], {
      eoseTimeout: PAGE_TIMEOUT_MS,
      alreadyHaveEvent: (id) => known.has(id),
      receivedEvent: (_, id) => ids.push(id),
      onevent(event) {
        known.set(event.id, event.created_at);
        fresh.push(event);
      },
      oneose() {
        done = true;
        subscription.close();
        // The library also reports "done" when time runs out. But half a leaderboard must not pass for a whole one.
        if (Date.now() >= deadline) reject(new RelayError('answers too slowly, data incomplete'));
        else resolve({ ids, fresh });
      },
      onclose(reason) {
        if (!done) reject(new RelayError(`connection closed: ${reason}`));
      },
    });
  });
}
