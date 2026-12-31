import { decrypt, encrypt, getConversationKey } from 'nostr-tools/nip44';
import { finalizeEvent, verifyEvent, type Event } from 'nostr-tools/pure';
import { cleanPiece } from './feedback';
import { playerId } from './player';
import { cleanBatch, RETENTION_DAYS, TRACK_KIND, type Batch } from './protocol';

/**
 * A packet is a Nostr event within another one. The inner event is signed with the key pair of the player and says
 * who it was. It is encrypted for the owner. The outer event is signed with a throwaway key, so relays and everyone
 * else cannot see which player a packet belongs to.
 */
const DAY_S = 86_400;
const MAX_DRIFT_S = 60;
/** Before there were key pairs, packets contained a random ID. IDs made from a key are longer, so they cannot be claimed this way. */
const OLD_ID = /^[A-Za-z0-9_-]{8,31}$/;

export interface Sender {
  /** Throwaway secret key */
  secret: Uint8Array;
  conversation: Uint8Array;
}

export const createSender = (secret: Uint8Array, owner: string): Sender => ({ secret, conversation: getConversationKey(secret, owner) });

export function sealPacket({ p: _, ...batch }: Batch, player: Uint8Array, owner: string, sender: Sender, at: number): Event {
  const inner = finalizeEvent({ kind: TRACK_KIND, created_at: at, tags: [['p', owner]], content: JSON.stringify(batch) }, player);
  return finalizeEvent({
    kind: TRACK_KIND, created_at: at, tags: [['p', owner], ['expiration', String(at + RETENTION_DAYS * DAY_S)]],
    content: encrypt(JSON.stringify(inner), sender.conversation),
  }, sender.secret);
}

/** Opens a packet whose outer signature has been verified. Gives null for everything that is not in order. */
export function openPacket(event: Event, ownerKey: Uint8Array, owner: string): Batch | null {
  try {
    const content = JSON.parse(decrypt(event.content, getConversationKey(ownerKey, event.pubkey)));
    if (content.v === 1) return typeof content.p === 'string' && OLD_ID.test(content.p) ? cleanBatch(content, content.p) : null;
    const inner: Event = content;
    // Otherwise another recipient could pass on what a player has sent to them.
    const forOwner = inner.kind === TRACK_KIND && inner.tags.some((t) => t[0] === 'p' && t[1] === owner);
    if (!forOwner || Math.abs(inner.created_at - event.created_at) > MAX_DRIFT_S || !verifyEvent(inner)) return null;
    const packed = JSON.parse(inner.content);
    const batch = cleanBatch(packed, playerId(inner.pubkey));
    const fb = cleanPiece(packed?.fb);
    return batch && fb ? { ...batch, fb } : batch;
  } catch {
    return null;
  }
}
