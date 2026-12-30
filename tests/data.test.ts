import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { cidOf, createArchive, readArchive } from '../src/app/data/archive';
import { Store } from '../src/app/data/store';
import { deriveAesKey, deriveBytes, fromBase64, fromHex, open, seal, toBase64, toHex } from '../src/app/identity/keys';
import { cleanBatch, cleanText } from '../src/shared/protocol';
import { ANNA, packet, testSession } from './helpers';

const now = Math.floor(Date.now() / 1000);
const batch = (more = {}) => ({ v: 1, app: 'word-quiz', s: 'session-1', p: 'player-1', ev: [{ n: 'game_start', t: now, d: {} }], ...more });

describe('Checking foreign data', () => {
  it('lets only known fields in the right form pass', () => {
    const clean = cleanBatch({
      ...batch(), ref: ANNA.toUpperCase().replace('0X', '0x'), evil: 1,
      ev: [
        { n: 'score', t: now + 0.7, d: { points: 5, nickname: ' Mia\u202E\n ', nested: {}, bad: NaN, 'no key': 1, long: 'x'.repeat(99) } },
        { n: '__proto__', t: now }, { n: 'no_time' }, null,
      ],
    });
    expect(clean).toEqual({
      v: 1, app: 'word-quiz', s: 'session-1', p: 'player-1', ref: ANNA,
      ev: [{ n: 'score', t: now, d: { points: 5, nickname: 'Mia', long: 'x'.repeat(64) } }],
    });
  });

  it('rejects incomplete packets', () => {
    for (const bad of [null, [], 'x', batch({ v: 2 }), batch({ app: 'A B' }), batch({ s: 'x' }), batch({ p: 1 }), batch({ ev: [] })]) {
      expect(cleanBatch(bad)).toBeNull();
    }
    expect(cleanBatch(batch({ ref: 'javascript:alert(1)' }))).not.toHaveProperty('ref');
  });

  it('removes invisible characters, but not umlauts or emojis', () => {
    expect(cleanText('Jürgen 🥷\u0000\u200B')).toBe('Jürgen 🥷');
  });
});

describe('Store', () => {
  it('decrypts its own packets and skips everything else', async () => {
    const me = testSession();
    const store = await Store.open(me);
    const good = packet(me, batch(), now);
    const added = await store.add([
      good, good,
      packet(testSession(), batch(), now), // to somebody else
      packet(me, 'not JSON', now),
      packet(me, batch({ app: '<b>' }), now),
      packet(me, batch(), now + 9_999), // from the future
    ]);
    expect(added).toEqual([{ id: good.id, at: now, batch: batch() }]);
    expect(await store.entries()).toEqual([{ id: good.id, at: now, batch: batch() }]);
    expect(await store.rawBetween(now, now + 1)).toHaveLength(1);
    expect(await store.rawBetween(now - 9, now)).toHaveLength(0);
  });

  it('corrects times that do not match the packet', async () => {
    const me = testSession();
    const store = await Store.open(me);
    await store.add([packet(me, batch({ ev: [{ n: 'score', t: now - 40 * 86_400, d: {} }, { n: 'score', t: now - 60, d: {} }] }), now)]);
    expect((await store.entries())[0]!.batch.ev.map((e) => e.t)).toEqual([now, now - 60]);
  });
});

describe('Archive', () => {
  it('computes the same CID as IPFS', async () => {
    // Expected value computed independently with Python (hashlib, base64)
    expect(await cidOf(new TextEncoder().encode('hello world'))).toBe('bafkreifzjut3te2nhyekklss27nh3k72ysco7y32koao5eei66wof36n5e');
  });

  it('can be read again and detects changes', async () => {
    const me = testSession();
    const events = [packet(me, batch(), now), packet(me, batch(), now - 5)];
    const archive = await createArchive('2027-01', events);
    expect(archive.events).toBe(2);
    expect((await readArchive(archive.file)).map((e) => e.id)).toEqual([events[1]!.id, events[0]!.id]);
    expect((await createArchive('2027-01', [...events].reverse())).cid).toBe(archive.cid);

    const forged = await createArchive('2027-01', [{ ...events[0]!, created_at: now - 99 }]);
    expect(await readArchive(forged.file)).toEqual([]);
  });
});

describe('Keys', () => {
  it('derives different keys per purpose, but always the same ones', async () => {
    const secret = new Uint8Array(32).fill(7);
    expect(toHex(await deriveBytes(secret, 'a'))).toBe(toHex(await deriveBytes(secret, 'a')));
    expect(toHex(await deriveBytes(secret, 'a'))).not.toBe(toHex(await deriveBytes(secret, 'b')));
  });

  it('opens only with the right key', async () => {
    const [right, wrong] = await Promise.all([1, 2].map((n) => deriveAesKey(new Uint8Array(32).fill(n), 'box')));
    const sealed = fromBase64(toBase64(await seal(right!, { ä: 1 })));
    expect(await open(right!, sealed)).toEqual({ ä: 1 });
    await expect(open(wrong!, sealed)).rejects.toThrow();
    expect(toHex(fromHex('0x00ff10'))).toBe('0x00ff10');
  });
});
