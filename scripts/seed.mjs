// Fills a relay with made-up data, so there is something to see during development. The data belongs to two games
// with the IDs "space-runner" (board "arcade") and "word-quiz" (board "classic"). Add them in the settings to see it.
// Usage: node scripts/seed.mjs <npub> [ws://localhost:7447]
import { pathToFileURL } from 'node:url';
import { decode } from 'nostr-tools/nip19';
import { encrypt, getConversationKey } from 'nostr-tools/nip44';
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import { WebSocket } from 'ws';

const DAY = 86_400;
const NAMES = ['Mia', 'Leo', 'Emma', 'Noah', 'Lina', 'Paul', 'Ida', 'Ben', 'Ella', 'Finn'];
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
        packets.push(packet(recipient, at, {
          v: 1, app, s: `seed-${packets.length}-${day}`, p: `seed-player-${player}`, ...(ref ? { ref } : {}),
          ev: [
            { n: 'session_start', t: at - 50, d: from > 0.7 ? { from: from > 0.85 ? 'github.com' : 'news.ycombinator.com' } : {} },
            { n: 'active', t: at, d: { seconds: Math.round(20 + next() * 400) } },
            ...(played ? [
              { n: 'game_start', t: at - 40, d: {} },
              { n: 'score', t: at, d: { board, points: Math.round(max * (0.2 + next() * 0.8)), seconds: 100, nickname: NAMES[player % NAMES.length] } },
            ] : []),
          ],
        }));
      }
    }
  }
  return packets;
}

export function packet(recipient, at, batch) {
  const secret = generateSecretKey();
  return finalizeEvent({ kind: 4711, created_at: at, tags: [['p', recipient]], content: encrypt(JSON.stringify(batch), getConversationKey(secret, recipient)) }, secret);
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
