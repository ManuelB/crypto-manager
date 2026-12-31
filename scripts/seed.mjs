// Fills a relay with made-up data of two games, so there is something to see during development.
// Usage: node scripts/seed.mjs <npub> [ws://localhost:7447]
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { decode } from 'nostr-tools/nip19';
import { encrypt, getConversationKey } from 'nostr-tools/nip44';
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import { WebSocket } from 'ws';

const DAY = 86_400;
const NAMES = ['Mia', 'Leo', 'Emma', 'Noah', 'Lina', 'Paul', 'Ida', 'Ben', 'Ella', 'Finn'];
const DEVICES = [['desktop', 'Windows', 'Chrome'], ['phone', 'Android', 'Chrome'], ['phone', 'iOS', 'Safari'], ['desktop', 'macOS', 'Safari'], ['tablet', 'iOS', 'Safari'], ['desktop', 'Linux', 'Firefox'], ['tv', 'TV', 'other']];
export const AFFILIATES = ['0x1111111111111111111111111111111111111111', '0x2222222222222222222222222222222222222222', '0x3333333333333333333333333333333333333333'];

/** Same sequence on every run, so tests stay comparable */
function random(seed) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
}

export function samplePackets(recipient, now = Math.floor(Date.now() / 1000), days = 28) {
  const next = random(42);
  const packets = [];
  for (let day = days; day >= 0; day--) {
    for (const [app, board, base, max] of [['space-runner', 'arcade', 6, 4200], ['word-quiz', 'classic', 4, 990]]) {
      const visits = Math.round(base + next() * 6 + (days - day) * 0.25);
      for (let i = 0; i < visits; i++) {
        const at = Math.min(now - 60, now - day * DAY - Math.floor(next() * DAY * 0.5));
        const player = Math.floor(next() * 60);
        const from = next();
        const ref = from < 0.18 ? AFFILIATES[Math.floor(next() * next() * 3)] : undefined;
        const played = next() < 0.8;
        const points = Math.round(max * (0.2 + next() * 0.8));
        const [device, os, browser] = DEVICES[Math.floor(next() * next() * DEVICES.length)];
        const control = device === 'desktop' ? 'keyboard' : 'touch';
        packets.push(packet(recipient, at, playerKey(app, player), {
          app, s: `seed-${packets.length}-${day}`, ...(ref ? { ref } : {}),
          ev: [
            { n: 'session_start', t: at - 150, d: { device, os, browser, lang: 'en-GB', ...(from > 0.7 ? { from: from > 0.85 ? 'github.com' : 'news.ycombinator.com' } : {}) } },
            { n: 'screen', t: at - 150, d: { name: 'start' } },
            { n: 'loaded', t: at - 147, d: { seconds: 1 + Math.round(next() * 5) } },
            ...(next() < 0.9 ? [{ n: 'screen', t: at - 130, d: { name: 'menu' } }] : []),
            ...(played ? [
              { n: 'game_start', t: at - 110, d: { mode: board, control } },
              { n: 'screen', t: at - 110, d: { name: 'round' } },
              { n: 'round_finish', t: at - 10, d: { points, seconds: 100, hits: Math.round(points / 30), control, fps: 60 - Math.round(next() * 25) } },
              { n: 'score', t: at - 10, d: { board, points, seconds: 100, ...(player % 3 ? { nickname: NAMES[player % NAMES.length] } : {}) } },
              { n: 'screen', t: at - 10, d: { name: 'results' } },
            ] : []),
            { n: 'active', t: at, d: { seconds: Math.round(20 + next() * 400) } },
          ],
        }));
      }
    }
  }
  return packets;
}

/** Always the same key pair for the same made-up player */
export const playerKey = (app, player) => createHash('sha256').update(`seed ${app} ${player}`).digest();

/** The same format as in src/shared/packet.ts */
export function packet(recipient, at, player, batch) {
  const secret = generateSecretKey();
  const tags = [['p', recipient]];
  const inner = finalizeEvent({ kind: 4711, created_at: at, tags, content: JSON.stringify(batch) }, player);
  return finalizeEvent({ kind: 4711, created_at: at, tags, content: encrypt(JSON.stringify(inner), getConversationKey(secret, recipient)) }, secret);
}

export async function send(relay, packets) {
  const socket = new WebSocket(relay);
  await new Promise((done, fail) => socket.once('open', done).once('error', fail));
  let open = packets.length;
  await new Promise((done, fail) => {
    socket.once('close', () => fail(new Error(`${relay} closed the connection, ${open} packets are missing`)));
    socket.on('message', (m) => { if (JSON.parse(String(m))[0] === 'OK' && --open === 0) done(); });
    packets.forEach((p) => socket.send(JSON.stringify(['EVENT', p])));
  });
  socket.close();
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , npub, relay = 'ws://localhost:7447'] = process.argv;
  if (!npub) throw new Error('Usage: node scripts/seed.mjs <npub> [relay]');
  const packets = samplePackets(decode(npub).data);
  await send(relay, packets);
  console.log(`${packets.length} packets sent to ${relay}`);
}
