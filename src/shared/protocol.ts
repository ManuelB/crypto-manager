import type { Piece } from './feedback';

/**
 * The format in which games deposit data. Shared by the SDK and the app.
 *
 * A packet is a Nostr event of kind TRACK_KIND. All that can be read from outside is the recipient's public key,
 * a throwaway key of the sender, time and size. The content is encrypted with NIP-44, see packet.ts.
 */
export const TRACK_KIND = 4711;
/** After this, relays may delete a packet (NIP-40). Enough for a monthly contest and its evaluation. */
export const RETENTION_DAYS = 100;

export const DEFAULT_RELAYS = [
  'wss://nos.lol',
  'wss://relay.primal.net',
  'wss://nostr.mom',
  'wss://offchain.pub',
];

/** Take the place of a default relay that refuses, for example because of too many requests (429). Tested like the others. */
export const SPARE_RELAYS = [
  'wss://relay.snort.social',
  'wss://nostr.bitcoiner.social',
  'wss://purplerelay.com',
];

export type Value = string | number | boolean;

export interface TrackEvent {
  /** Name, e.g. "game_start" */
  n: string;
  /** Unix time in seconds */
  t: number;
  d: Record<string, Value>;
}

export interface Batch {
  app: string;
  /** Session: one page view */
  s: string;
  /** Player: ID made from their public key, see player.ts. It is not part of the packet but follows from its signature. */
  p: string;
  /** Wallet address of the affiliate who referred the visit */
  ref?: string;
  ev: TrackEvent[];
  /** Feedback, or a part of it. Not checked by cleanBatch, see packet.ts. */
  fb?: Piece;
}

const APP = /^[a-z][a-z0-9-]{0,39}$/;
const NAME = /^[a-z][a-z0-9_]{0,39}$/;
const ID = /^[A-Za-z0-9_-]{8,32}$/;
const ADDRESS = /^0x[0-9a-fA-F]{40}$/;
const MAX_EVENTS = 200;
export const MAX_FIELDS = 12;
export const MAX_TEXT = 64;

export const isAppId = (v: unknown): v is string => typeof v === 'string' && APP.test(v);
export const isWalletAddress = (v: unknown): v is `0x${string}` => typeof v === 'string' && ADDRESS.test(v);

/** Removes control and direction characters, so a name cannot garble the display. */
export function cleanText(v: string): string {
  return v.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '').trim().slice(0, MAX_TEXT);
}

export function cleanEvent(v: unknown): TrackEvent | null {
  if (!isObject(v) || typeof v.n !== 'string' || !NAME.test(v.n)) return null;
  if (typeof v.t !== 'number' || !Number.isFinite(v.t) || v.t < 0) return null;
  const d: Record<string, Value> = {};
  if (isObject(v.d)) {
    for (const [key, value] of Object.entries(v.d).slice(0, MAX_FIELDS)) {
      if (!NAME.test(key)) continue;
      if (typeof value === 'string') d[key] = cleanText(value);
      else if (typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))) d[key] = value;
    }
  }
  return { n: v.n, t: Math.floor(v.t), d };
}

/** Anyone can send packets. That is why nothing gets into the reports unchecked. */
export function cleanBatch(v: unknown, player: string): Batch | null {
  if (!isObject(v) || !isAppId(v.app) || !isId(v.s) || !Array.isArray(v.ev)) return null;
  const ev = v.ev.slice(0, MAX_EVENTS).map(cleanEvent).filter((e) => e !== null);
  if (ev.length === 0) return null;
  const batch: Batch = { app: v.app, s: v.s, p: player, ev };
  if (isWalletAddress(v.ref)) batch.ref = v.ref.toLowerCase();
  return batch;
}

const isId = (v: unknown): v is string => typeof v === 'string' && ID.test(v);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);
