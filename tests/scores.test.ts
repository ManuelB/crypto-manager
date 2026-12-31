import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain JavaScript without types
import { startRelay } from '../scripts/dev-relay.mjs';
import { createLeaderboard, type View } from '../src/sdk';
import { playerId, playerName } from '../src/shared/player';
import { cleanName, currentMonth, HIDDEN_KIND, HIDDEN_LIST, SCORE_KIND, ScoreTable, slotOf } from '../src/shared/scores';

const owner = generateSecretKey();
const adminKey = npubEncode(getPublicKey(owner));
const now = Math.floor(Date.now() / 1000);
const entry = (key: Uint8Array, at: number, content: unknown, slot = 'runner:arcade:2027-01') =>
  finalizeEvent({ kind: SCORE_KIND, created_at: at, tags: [['d', slot], ['p', getPublicKey(owner)]], content: typeof content === 'string' ? content : JSON.stringify(content) }, key);
const hide = (key: Uint8Array, at: number, players: string[]) =>
  finalizeEvent({ kind: HIDDEN_KIND, created_at: at, tags: [['d', HIDDEN_LIST], ...players.map((p) => ['p', p])], content: '' }, key);

describe('Score table', () => {
  it('keeps the latest version, sorts by points and drops withdrawn or damaged entries', () => {
    const [a, b, c, d] = [1, 2, 3, 4].map(() => generateSecretKey());
    const table = new ScoreTable(getPublicKey(owner));
    const events = [
      entry(a!, now - 9, { name: 'Ann', points: 5, seconds: 60 }), entry(a!, now - 5, { name: 'Ann', points: 7, seconds: 60, details: { squats: 9, x: 'y' } }),
      entry(b!, now - 8, { name: 'Bo', points: 7, seconds: 60 }), entry(c!, now - 8, { name: 'Cy', points: 9, seconds: 60 }), entry(c!, now - 1, ''),
      entry(d!, now, { name: ' ', points: 1, seconds: 1 }), entry(b!, now, { name: 'player 0a1b2', points: 2, seconds: 1 }, 'runner:b:2027-01'), entry(d!, now, { name: 'D', points: 1.5, seconds: 1 }, 'runner:b:2027-01'), entry(d!, now, { name: 'D', points: 1, seconds: 1 }, 'bad slot'),
      entry(d!, now + 9_999, { name: 'Future', points: 1, seconds: 1 }, 'runner:c:2027-01'),
    ];
    for (const order of [events, [...events].reverse()]) order.forEach((e) => table.add(e));
    expect(table.scores().map((s) => [s.name, s.points, s.details])).toEqual([
      ['Bo', 7, {}], ['Ann', 7, { squats: 9 }],
      // Whoever has no name, or claims a generated one, gets the one that belongs to their key.
      [playerName(playerId(getPublicKey(b!))), 2, {}], [playerName(playerId(getPublicKey(d!))), 1, {}],
    ]);
  });

  it('only lets the owner hide players', () => {
    const player = getPublicKey(generateSecretKey());
    const table = new ScoreTable(getPublicKey(owner));
    expect(table.add(hide(generateSecretKey(), now, [player]))).toBe(false);
    expect(table.isHidden(player)).toBe(false);
    table.add(hide(owner, now - 5, [player]));
    expect(table.isHidden(player)).toBe(true);
    table.add(hide(owner, now, []));
    table.add(hide(owner, now - 5, [player]));
    expect(table.isHidden(player)).toBe(false);
  });

  it('cleans names and checks slots', () => {
    expect(cleanName(' Ninja\u202E\n🥷 with a very long name')).toBe('Ninja🥷 with a very l');
    expect(cleanName(5)).toBe('');
    expect(() => slotOf('runner', 'a:b', '2027-01')).toThrow();
    expect(currentMonth()).toMatch(/^\d{4}-\d{2}$/);
  });
});

describe('Leaderboard in the SDK', () => {
  // Another port for every test, because the SDK avoids relays that have just gone away.
  let port = 7490;
  let relay: { events: Map<string, unknown>; close(): Promise<void> };
  const stops: (() => void)[] = [];
  const storage = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), get length() { return data.size; } };
  };
  const board = () => createLeaderboard({ app: 'runner', adminKey, relays: [`ws://localhost:${port}`], boards: { arcade: { maxPoints: 1000, minSeconds: 10 } } });

  beforeEach(() => { relay = startRelay(++port); });
  afterEach(async () => {
    stops.splice(0).forEach((stop) => stop());
    vi.unstubAllGlobals();
    await relay.close();
  });

  const follow = (board: ReturnType<typeof createLeaderboard>, which: { board?: string } = { board: 'arcade' }) => {
    const seen: { view: View } = { view: { state: 'loading', rows: [] } };
    stops.push(board.watch(which, (v) => { seen.view = v; }));
    return seen;
  };

  it('publishes the best result of a player without asking for a name, live for everyone, and takes it back', async () => {
    vi.stubGlobal('localStorage', storage());
    const mine = board();
    const own = follow(mine);
    await vi.waitFor(() => expect(own.view.state).toBe('ready'), 3000);

    const name = mine.nameOf();
    expect(name).toMatch(/^Player [0-9a-f]{5}$/);
    expect(mine.submit({ board: 'arcade', points: 500, seconds: 60 })).toBe(true);
    expect(mine.submit({ board: 'arcade', points: 400, seconds: 60 })).toBe(false);
    expect(mine.submit({ board: 'arcade', points: 600, seconds: 60, details: { squats: 7 } })).toBe(true);
    expect(mine.submit({ board: 'arcade', points: 1001, seconds: 60 })).toBe(false);
    expect(mine.submit({ board: 'arcade', points: 900, seconds: 9 })).toBe(false);
    // A second person at the same device
    expect(mine.submit({ player: 1, name: 'Second Player', board: 'arcade', points: 550, seconds: 60 })).toBe(true);
    await vi.waitFor(() => expect(own.view.rows.map((r) => [r.place, r.name, r.points, r.own])).toEqual([[1, name, 600, true], [2, 'Second Player', 550, true]]), 3000);
    expect(name).toBe(playerName(playerId(own.view.rows[0]!.player)));

    // A pseudonym also changes what is already published.
    mine.rename('Ninja Cat');
    await vi.waitFor(() => expect(own.view.rows.map((r) => [r.name, r.points, r.details])).toEqual([['Ninja Cat', 600, { squats: 7 }], ['Second Player', 550, {}]]), 3000);
    mine.rename('Player 00000');
    expect(mine.nameOf()).toBe(name);
    mine.rename('Ninja Cat');

    // Another browser: the same name does not take over the entry
    vi.stubGlobal('localStorage', storage());
    const other = board();
    const seen = follow(other);
    other.submit({ name: 'Ninja Cat', board: 'arcade', points: 100, seconds: 60 });
    await vi.waitFor(() => expect(seen.view.rows.map((r) => [r.points, r.own])).toEqual([[600, false], [550, false], [100, true]]), 3000);
  });

  it('withdraws everything and stays off the leaderboard until the player joins again', async () => {
    const mineStorage = storage();
    vi.stubGlobal('localStorage', mineStorage);
    const mine = board();
    const own = follow(mine);
    mine.submit({ name: 'Ninja Cat', board: 'arcade', points: 600, seconds: 60 });
    mine.submit({ player: 1, board: 'arcade', points: 550, seconds: 60 });
    await vi.waitFor(() => expect(own.view.rows).toHaveLength(2), 3000);

    mine.removeAll();
    expect([mine.hasEntries(), mine.joined()]).toEqual([false, false]);
    expect(mineStorage.getItem('cm:runner:keys')).toBe('{"stats":false,"left":true,"players":[]}');
    expect(mine.submit({ board: 'arcade', points: 700, seconds: 60 })).toBe(false);
    await vi.waitFor(() => expect(own.view.rows).toEqual([]), 3000);
    expect(JSON.stringify([...relay.events.values()])).not.toContain('Ninja Cat');

    mine.join();
    expect(mine.submit({ board: 'arcade', points: 100, seconds: 60 })).toBe(true);
    await vi.waitFor(() => expect(own.view.rows.map((r) => [r.points, r.own])).toEqual([[100, true]]), 3000);
  });

  it('watches all boards at once and counts places per board', async () => {
    vi.stubGlobal('localStorage', storage());
    const two = createLeaderboard({ app: 'runner', adminKey, relays: [`ws://localhost:${port}`], boards: { arcade: { maxPoints: 1000, minSeconds: 10 }, easy: { maxPoints: 50, minSeconds: 10 } } });
    const all = follow(two, {});
    two.submit({ board: 'arcade', points: 600, seconds: 60 });
    two.submit({ board: 'easy', points: 40, seconds: 60 });
    two.submit({ player: 1, board: 'easy', points: 50, seconds: 60 });
    await vi.waitFor(() => expect(all.view.rows.map((r) => [r.board, r.place, r.points])).toEqual([['arcade', 1, 600], ['easy', 1, 50], ['easy', 2, 40]]), 3000);
  });

  it('takes over entries from the time when every pseudonym had its own key', async () => {
    const data = storage();
    vi.stubGlobal('localStorage', data);
    const key = generateSecretKey();
    const slot = slotOf('runner', 'arcade', currentMonth());
    relay.events.set('old', entry(key, now - 60, { name: 'Ninja Cat', points: 300, seconds: 60 }, slot));
    data.setItem('cm:runner:players', JSON.stringify({ 'ninja cat': { key: Buffer.from(key).toString('hex'), best: { [slot]: { points: 300, at: now - 60 } } } }));
    const mine = board();
    const own = follow(mine);
    await vi.waitFor(() => expect(own.view.rows.map((r) => [r.name, r.own])).toEqual([['Ninja Cat', true]]), 3000);
    mine.removeAll();
    await vi.waitFor(() => expect(own.view.rows).toEqual([]), 3000);
    expect(data.getItem('cm:runner:players')).toBeNull();
  });
});
