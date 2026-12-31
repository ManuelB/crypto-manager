import 'fake-indexeddb/auto';
import { describe, expect, it } from 'vitest';
import { cidOf, createArchive, readArchive } from '../src/app/data/archive';
import { Store } from '../src/app/data/store';
import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { deriveAesKey, deriveBytes, fromBase64, fromHex, open, seal, toBase64, toHex } from '../src/app/identity/keys';
import { cleanBatch, cleanText } from '../src/shared/protocol';
import { playerId, playerName } from '../src/shared/player';
import { TRACK_KIND } from '../src/shared/protocol';
import { ANNA, packet, packetOf, testSession } from './helpers';

const now = Math.floor(Date.now() / 1000);
const batch = (more = {}) => ({ app: 'word-quiz', s: 'session-1', p: 'player-1', ev: [{ n: 'game_start', t: now, d: {} }], ...more });

describe('Checking foreign data', () => {
  it('lets only known fields in the right form pass', () => {
    const clean = cleanBatch({
      ...batch(), ref: ANNA.toUpperCase().replace('0X', '0x'), evil: 1,
      ev: [
        { n: 'score', t: now + 0.7, d: { points: 5, nickname: ' Mia\u202E\n ', nested: {}, bad: NaN, 'no key': 1, long: 'x'.repeat(99) } },
        { n: '__proto__', t: now }, { n: 'no_time' }, null,
      ],
    }, 'player-1');
    expect(clean).toEqual({
      app: 'word-quiz', s: 'session-1', p: 'player-1', ref: ANNA,
      ev: [{ n: 'score', t: now, d: { points: 5, nickname: 'Mia', long: 'x'.repeat(64) } }],
    });
  });

  it('rejects incomplete packets', () => {
    for (const bad of [null, [], 'x', batch({ app: 'A B' }), batch({ s: 'x' }), batch({ ev: [] })]) {
      expect(cleanBatch(bad, 'player-1')).toBeNull();
    }
    expect(cleanBatch(batch({ ref: 'javascript:alert(1)' }), 'player-1')).not.toHaveProperty('ref');
  });

  it('removes invisible characters, but not umlauts or emojis', () => {
    expect(cleanText('Jürgen 🥷\u0000\u200B')).toBe('Jürgen 🥷');
  });
});

describe('Store', () => {
  it('decrypts its own packets and skips everything else', async () => {
    const me = testSession();
    const store = await Store.open(me);
    const player = generateSecretKey();
    const p = playerId(getPublicKey(player));
    const good = packetOf(me, player, batch(), now);
    const added = await store.add([
      good, good,
      packetOf(testSession(), player, batch(), now), // to somebody else
      packet(me, 'not JSON', now), packet(me, 'null', now), packet(me, { kind: TRACK_KIND }, now),
      packetOf(me, player, batch({ app: '<b>' }), now),
      packetOf(me, player, batch(), now + 9_999), // from the future
    ]);
    expect(added).toEqual([{ id: good.id, at: now, batch: batch({ p }) }]);
    expect(await store.entries()).toEqual([{ id: good.id, at: now, batch: batch({ p }) }]);
    expect(await store.rawBetween(now, now + 1)).toHaveLength(1);
    expect(await store.rawBetween(now - 9, now)).toHaveLength(0);
  });

  it('knows players by their signature, not by what a packet claims', async () => {
    const me = testSession();
    const other = testSession();
    const store = await Store.open(me);
    const [player, thief] = [generateSecretKey(), generateSecretKey()];
    const p = playerId(getPublicKey(player));
    const inner = (key: Uint8Array, at = now, owner = me.publicKey) =>
      finalizeEvent({ kind: TRACK_KIND, created_at: at, tags: [['p', owner]], content: JSON.stringify(batch()) }, key);
    expect(await store.add([
      packet(me, { ...inner(thief), pubkey: getPublicKey(player) }, now), // signature of somebody else
      packet(me, { ...inner(player), content: JSON.stringify(batch({ s: 'session-2' })) }, now), // changed afterwards
      packet(me, inner(player, now, other.publicKey), now), // passed on by another recipient
      packet(me, inner(player, now - 3600), now), // old one in a new envelope
      packet(me, batch({ v: 1, p }), now), // the old format with the ID of a key pair
    ])).toEqual([]);
    const [claimed, old] = await store.add([packetOf(me, thief, batch({ p }), now), packet(me, batch({ v: 1, p: 'a1b2c3d4e5f6a1b2c3d4e5f6' }), now)]);
    expect(claimed!.batch.p).toBe(playerId(getPublicKey(thief)));
    expect(old!.batch.p).toBe('a1b2c3d4e5f6a1b2c3d4e5f6');
  });

  it('corrects times that do not match the packet', async () => {
    const me = testSession();
    const store = await Store.open(me);
    await store.add([packetOf(me, generateSecretKey(), batch({ ev: [{ n: 'score', t: now - 40 * 86_400, d: {} }, { n: 'score', t: now - 60, d: {} }] }), now)]);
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
    const events = [packetOf(me, generateSecretKey(), batch(), now), packetOf(me, generateSecretKey(), batch(), now - 5)];
    const archive = await createArchive('2027-01', events);
    expect(archive.events).toBe(2);
    expect((await readArchive(archive.file)).map((e) => e.id)).toEqual([events[1]!.id, events[0]!.id]);
    expect((await createArchive('2027-01', [...events].reverse())).cid).toBe(archive.cid);

    const forged = await createArchive('2027-01', [{ ...events[0]!, created_at: now - 99 }]);
    expect(await readArchive(forged.file)).toEqual([]);
  });
});

describe('Names of players without a pseudonym', () => {
  it('start with "Player" and five digits of the hash of the public key', () => {
    // Expected value computed independently: printf '%064x' 1 | xxd -r -p | sha256sum
    expect(playerId('0'.repeat(63) + '1')).toBe('ec4916dd28fc4c10d78e287ca5d9cc51');
    expect(playerName(playerId('0'.repeat(63) + '1'))).toBe('Player ec491');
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
