import 'fake-indexeddb/auto';
import { npubEncode } from 'nostr-tools/nip19';
import { generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error no types
import { WebSocket } from 'ws';
// @ts-expect-error plain JavaScript without types
import { startRelay } from '../scripts/dev-relay.mjs';
import { packet, testSession } from './helpers';

interface TestRelay {
  events: Map<string, Event>;
  state: { limit: '' | 'connect' | 'events'; connections: number };
  close(): Promise<void>;
}
// Other ports for every test, because connections of the previous one keep trying for a while.
let first = 7506;
let relays: TestRelay[] = [];
let urls: string[] = [];
const cleanup: (() => unknown)[] = [];

beforeEach(() => {
  vi.resetModules(); // forgets which relays have refused
  first += 4;
  relays = [0, 1, 2, 3].map((n) => startRelay(first + n));
  const [a, b, c, d] = (urls = [0, 1, 2, 3].map((n) => `ws://localhost:${first + n}`));
  vi.doMock('../src/shared/protocol', async (original) => ({ ...(await original<object>()), DEFAULT_RELAYS: [a, b], SPARE_RELAYS: [c, d] }));
});
afterEach(async () => {
  for (const stop of cleanup.splice(0)) stop();
  vi.unstubAllGlobals();
  await Promise.all(relays.map((r) => r.close()));
});
const connections = () => relays.map((r) => r.state.connections);
const stored = () => relays.map((r) => r.events.size);

describe('A relay answers 429', () => {
  const owner = generateSecretKey();
  const leaderboard = async () => {
    const data = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k) });
    const { createLeaderboard } = await import('../src/sdk');
    return createLeaderboard({ app: 'runner', adminKey: npubEncode(getPublicKey(owner)), boards: { a: { maxPoints: 100, minSeconds: 1 } } });
  };

  it('SDK: uses one connection per relay for reading and sending, and leaves the spare ones alone', async () => {
    const board = await leaderboard();
    const rows = vi.fn();
    cleanup.push(board.watch({ board: 'a' }, rows), board.watch({}, rows));
    board.submit({ board: 'a', points: 5, seconds: 9 });
    await vi.waitFor(() => expect(stored()).toEqual([1, 1, 0, 0]), 3000);
    expect(connections()).toEqual([1, 1, 0, 0]);
  });

  it('SDK: goes on to the next relay when connecting', async () => {
    relays[0]!.state.limit = 'connect';
    relays[2]!.state.limit = 'connect';
    const board = await leaderboard();
    let points: number[] = [];
    cleanup.push(board.watch({ board: 'a' }, (v) => { points = v.rows.map((r) => r.points); }));
    board.submit({ board: 'a', points: 5, seconds: 9 });
    await vi.waitFor(() => expect(stored()).toEqual([0, 1, 0, 1]), 3000);
    await vi.waitFor(() => expect(points).toEqual([5]), 3000);
    await new Promise((done) => setTimeout(done, 1500));
    expect(connections()).toEqual([1, 1, 1, 1]); // and does not come back right away
  });

  it('SDK: goes on to the next relay when a relay refuses events on an open connection', async () => {
    const board = await leaderboard();
    cleanup.push(board.watch({ board: 'a' }, () => {}));
    await vi.waitFor(() => expect(connections()).toEqual([1, 1, 0, 0]), 3000);
    relays[0]!.state.limit = relays[1]!.state.limit = 'events';
    board.submit({ board: 'a', points: 5, seconds: 9 });
    await vi.waitFor(() => expect(stored()).toEqual([0, 0, 1, 1]), 3000);
  });

  it('SDK: delivers withdrawn entries even if the statistics are turned off in the same moment', async () => {
    const { Connections } = await import('../src/shared/connections');
    const connections = new Connections(urls.slice(0, 2));
    const me = testSession();
    const [statistics, withdrawal] = [packet(me, 'x', 1_800_000_000), packet(me, 'y', 1_800_000_000)];
    const accepted = vi.fn();
    connections.send(statistics, () => {});
    connections.send(withdrawal, accepted);
    connections.drop([statistics.id]);
    await vi.waitFor(() => expect(accepted).toHaveBeenCalledTimes(1), 3000);
    expect(relays.flatMap((r) => [...r.events.keys()])).not.toContain(statistics.id);
  });

  it('manager: publishes, follows and fetches through the next relay', async () => {
    relays[0]!.state.limit = 'connect';
    // The WebSocket of Node calls the error handler of the library in an endless loop, unlike that of browsers.
    (await import('nostr-tools/pool')).useWebSocketImplementation(WebSocket);
    const { fetchAll, fetchLatest, follow, publish } = await import('../src/app/data/relays');
    const me = testSession();
    const filter = { kinds: [4711], '#p': [me.publicKey] };
    const got: string[] = [];
    let status = 0;
    cleanup.push(follow(urls.slice(0, 2), filter, { onEvent: (e) => got.push(e.id), onStatus: (n) => { status = n; }, onConnected() {} }));
    await vi.waitFor(() => expect(status).toBe(2), 3000);
    const event = packet(me, 'x', Math.floor(Date.now() / 1000));
    await publish(urls.slice(0, 2), event);
    expect(stored()).toEqual([0, 1, 1, 0]);
    await vi.waitFor(() => expect(got).toContain(event.id), 3000);
    expect((await fetchLatest(urls.slice(0, 2), filter))?.id).toBe(event.id);
    // A packet that only a spare relay has is found too.
    const other = packet(me, 'y', Math.floor(Date.now() / 1000));
    relays[3]!.events.set(other.id, other);
    const found: string[] = [];
    await fetchAll(urls.slice(0, 2), filter, new Map(), async (e) => { found.push(...e.map((q) => q.id)); });
    expect(found.sort()).toEqual([event.id, other.id].sort());
  });

  it('never sends anything to spare relays if someone only uses their own', async () => {
    const { withSpares } = await import('../src/shared/relayList');
    expect(withSpares(['wss://my.relay'])).toEqual(['wss://my.relay']);
    expect(withSpares([urls[1]!])).toEqual([urls[1], urls[2], urls[3]]);
  });
});
