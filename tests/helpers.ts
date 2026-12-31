import { encrypt, getConversationKey } from 'nostr-tools/nip44';
import { finalizeEvent, generateSecretKey, getPublicKey, type Event } from 'nostr-tools/pure';
import { createSender, sealPacket } from '../src/shared/packet';
import type { Batch } from '../src/shared/protocol';
import type { Session } from '../src/app/identity/identity';
import type { Bytes } from '../src/app/identity/keys';
import type { Entry } from '../src/app/data/store';
import { TRACK_KIND, type TrackEvent, type Value } from '../src/shared/protocol';

export const ANNA = '0x00000000000000000000000000000000000000aa';
export const BEN = '0x00000000000000000000000000000000000000bb';

export function testSession(): Session {
  const inboxKey = new Uint8Array(generateSecretKey()) as Bytes;
  return { inboxKey, publicKey: getPublicKey(inboxKey), npub: '', passkeyId: null };
}

/** As the SDK sends it */
export const packetOf = (session: Session, player: Uint8Array, batch: Partial<Batch>, at: number): Event =>
  sealPacket(batch as Batch, player, session.publicKey, createSender(generateSecretKey(), session.publicKey), at);

/** Any content in an outer event */
export function packet(session: Session, content: unknown, at: number): Event {
  const secret = generateSecretKey();
  return finalizeEvent({
    kind: TRACK_KIND, created_at: at, tags: [['p', session.publicKey]],
    content: encrypt(typeof content === 'string' ? content : JSON.stringify(content), getConversationKey(secret, session.publicKey)),
  }, secret);
}

let n = 0;
type Item = [name: string, t: number, d?: Record<string, Value>];

export function visit(app: string, player: string, items: Item[], ref?: string): Entry {
  const ev: TrackEvent[] = items.map(([name, t, d = {}]) => ({ n: name, t, d }));
  const id = String(++n);
  return { id, at: ev[0]!.t, batch: { app, s: `session-${id}`, p: `player-${player}`, ev, ...(ref ? { ref } : {}) } };
}
