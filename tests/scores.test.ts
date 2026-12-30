import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { npubEncode } from 'nostr-tools/nip19';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// @ts-expect-error plain JavaScript without types
import { startRelay } from '../scripts/dev-relay.mjs';
import { createLeaderboard, type View } from '../src/sdk';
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
      entry(d!, now, { name: ' ', points: 1, seconds: 1 }), entry(d!, now, { name: 'D', points: 1.5, seconds: 1 }, 'runner:b:2027-01'), entry(d!, now, { name: 'D', points: 1, seconds: 1 }, 'bad slot'),
      entry(d!, now + 9_999, { name: 'Future', points: 1, seconds: 1 }, 'runner:c:2027-01'),
    ];
    for (const order of [events, [...events].reverse()]) order.forEach((e) => table.add(e));
    expect(table.scores().map((s) => [s.name, s.points, s.details])).toEqual([['Bo', 7, {}], ['Ann', 7, { squats: 9 }]]);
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
  const PORT = 7483;
  let relay: { events: Map<string, unknown>; close(): Promise<void> };
  const stops: (() => void)[] = [];
  const storage = () => {
    const data = new Map<string, string>();
    return { getItem: (k: string) => data.get(k) ?? null, setItem: (k: string, v: string) => void data.set(k, v), removeItem: (k: string) => void data.delete(k), get length() { return data.size; } };
  };
  const board = () => createLeaderboard({ app: 'runner', adminKey, relays: [`ws://localhost:${PORT}`], boards: { arcade: { maxPoints: 1000, minSeconds: 10 } } });

  beforeEach(() => { relay = startRelay(PORT); });
  afterEach(async () => {
    stops.splice(0).forEach((stop) => stop());
    vi.unstubAllGlobals();
    await relay.close();
  });

  it('publishes the best result per name, live for everyone, and takes it back', async () => {
    vi.stubGlobal('localStorage', storage());
    const mine = board();
    let view: View = { state: 'loading', rows: [] };
    stops.push(mine.watch({ board: 'arcade' }, (v) => { view = v; }));
    await vi.waitFor(() => expect(view.state).toBe('ready'), 3000);

    expect(mine.submit({ name: 'Ninja Cat', board: 'arcade', points: 500, seconds: 60 })).toBe(true);
    expect(mine.submit({ name: 'ninja cat', board: 'arcade', points: 400, seconds: 60 })).toBe(false);
    expect(mine.submit({ name: 'Ninja Cat', board: 'arcade', points: 600, seconds: 60 })).toBe(true);
    expect(mine.submit({ name: 'Second Player', board: 'arcade', points: 550, seconds: 60 })).toBe(true);
    expect(mine.submit({ name: 'Ninja Cat', board: 'arcade', points: 1001, seconds: 60 })).toBe(false);
    expect(mine.submit({ name: 'Ninja Cat', board: 'arcade', points: 900, seconds: 9 })).toBe(false);
    expect(() => mine.submit({ name: '  ', board: 'arcade', points: 1, seconds: 60 })).toThrow(/pseudonym/);
    await vi.waitFor(() => expect(view.rows.map((r) => [r.place, r.name, r.points, r.own])).toEqual([[1, 'Ninja Cat', 600, true], [2, 'Second Player', 550, true]]), 3000);

    // Another browser: the same name does not take over the entry
    vi.stubGlobal('localStorage', storage());
    const other = board();
    let seen: View = { state: 'loading', rows: [] };
    stops.push(other.watch({ board: 'arcade' }, (v) => { seen = v; }));
    other.submit({ name: 'Ninja Cat', board: 'arcade', points: 100, seconds: 60 });
    await vi.waitFor(() => expect(seen.rows.map((r) => [r.points, r.own])).toEqual([[600, false], [550, false], [100, true]]), 3000);

    mine.removeAll();
    expect(mine.hasEntries()).toBe(false);
    await vi.waitFor(() => expect(seen.rows.map((r) => r.points)).toEqual([100]), 3000);
    expect(JSON.stringify([...relay.events.values()])).not.toContain('Second Player');
  });
});
