import 'fake-indexeddb/auto';
import type { Event } from 'nostr-tools/pure';
import { afterEach, expect, it, vi } from 'vitest';
// @ts-expect-error plain JavaScript without types
import { startRelay } from '../scripts/dev-relay.mjs';
import { fetchAll, follow, publish } from '../src/app/data/relays';
import { mergeEntries, Store } from '../src/app/data/store';
import { packet, testSession, visit } from './helpers';

const now = () => Math.floor(Date.now() / 1000);
const batch = { v: 1, app: 'word-quiz', s: 'session-1', p: 'player-1', ev: [{ n: 'game_start', t: now(), d: {} }] };
const cleanup: (() => unknown)[] = [];
afterEach(async () => { for (const stop of cleanup.splice(0).reverse()) await stop(); });

async function setup(port: number) {
  const me = testSession();
  const store = await Store.open(me);
  const relay = startRelay(port);
  const url = `ws://localhost:${port}`;
  const events: Event[] = [];
  const status: number[] = [];
  const onConnected = vi.fn();
  cleanup.push(() => relay.close());
  cleanup.push(follow([url], store.filter, { onEvent: (e) => events.push(e), onStatus: (n) => status.push(n), onConnected }));
  await vi.waitFor(() => expect(onConnected).toHaveBeenCalledTimes(1), 3000);
  return { me, store, relay, url, events, status, onConnected };
}

it('receives packets the moment they are sent, also late ones with an old date', async () => {
  const { me, store, url, events, status } = await setup(7481);
  const fresh = packet(me, batch, now());
  const late = packet(me, batch, now() - 20 * 86_400);
  const started = Date.now();
  await Promise.all([fresh, late, packet(testSession(), batch, now())].map((e) => publish([url], e)));
  await vi.waitFor(() => expect(events.map((e) => e.id).sort()).toEqual([fresh.id, late.id].sort()), { interval: 5 });
  expect(Date.now() - started).toBeLessThan(500);
  expect(status).toEqual([1]);
  expect(await store.add(events)).toHaveLength(2);
});

it('connects again after an outage and reports when missed packets can be fetched', async () => {
  const { me, store, relay, url, events, status, onConnected } = await setup(7482);
  await relay.close();
  await vi.waitFor(() => expect(status).toEqual([1, 0]), 3000);

  const missed = packet(me, batch, now());
  const again = startRelay(7482, new Map([[missed.id, missed], ...[1, 2].map((n) => { const e = packet(me, batch, now() + n); return [e.id, e] as const; })]));
  cleanup.push(() => again.close());
  await vi.waitFor(() => expect(onConnected).toHaveBeenCalledTimes(2), 6000);
  expect(status).toEqual([1, 0, 1]);

  const found: Event[] = [];
  await fetchAll([url], store.filter, new Map(), async (e) => { found.push(...e); });
  expect(found.map((e) => e.id)).toContain(missed.id);

  const after = packet(me, batch, now());
  await publish([url], after);
  await vi.waitFor(() => expect(events.map((e) => e.id)).toContain(after.id));
}, 15_000);

it('merges entries without duplicates and in order', () => {
  const [a, b, c] = [30, 10, 20].map((t) => visit('runner', 'a', [['game_start', t]]));
  const old = mergeEntries([], [a!, b!]);
  expect(mergeEntries(old, [c!, a!]).map((e) => e.at)).toEqual([10, 20, 30]);
  expect(mergeEntries(old, [a!])).toBe(old);
});
