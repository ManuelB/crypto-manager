import { DEFAULT_RELAYS, SPARE_RELAYS } from './protocol';

const RETRY_MS = [1_000, 2_000, 5_000, 15_000, 30_000];
const AVOID_MS = 60_000;
const MAX_AVOID_MS = 30 * 60_000;

interface Refusal {
  count: number;
  /** Not to be tried again before this, even if there is no other relay */
  retryAt: number;
  /** Until then, other relays are preferred */
  avoidUntil: number;
}
const refusals = new Map<string, Refusal>();
/** nostr-tools reports addresses with a slash at the end. */
const keyOf = (relay: string) => relay.replace(/\/$/, '');
const refusalOf = (relay: string) => refusals.get(keyOf(relay));

/**
 * Relays limit how often an address may connect and send. Browsers do not tell pages about the HTTP status 429, only
 * that the connection has failed. On open connections, relays say it in words.
 */
export const isLimited = (text: unknown): boolean => /rate.?limit|too many|too fast|slow down|\b429\b/i.test(String(text));

/** A relay could not be reached or wants less traffic. The next one takes its place, for a minute at first, then for longer and longer. */
export function refused(relay: string): void {
  const now = Date.now();
  const old = refusalOf(relay);
  const count = old && now < old.avoidUntil + MAX_AVOID_MS ? old.count + 1 : 1;
  refusals.set(keyOf(relay), {
    count, retryAt: now + RETRY_MS[Math.min(count, RETRY_MS.length) - 1]!, avoidUntil: now + Math.min(AVOID_MS * 2 ** (count - 1), MAX_AVOID_MS),
  });
}

export const works = (relay: string): void => void refusals.delete(keyOf(relay));

/** Whoever only uses relays of their own does not want data to go elsewhere. */
export const withSpares = (relays: readonly string[]): string[] =>
  [...new Set([...relays, ...(relays.some((r) => DEFAULT_RELAYS.includes(r)) ? SPARE_RELAYS : [])])];

/** All relays that may be tried now, best first: in the given order, and at the end those that have refused recently */
export function inOrder(relays: readonly string[]): string[] {
  const now = Date.now();
  const ready = withSpares(relays).filter((r) => (refusalOf(r)?.retryAt ?? 0) <= now);
  const avoided = (r: string) => (refusalOf(r)?.avoidUntil ?? 0) > now;
  return [...ready.filter((r) => !avoided(r)), ...ready.filter(avoided)];
}

/** Milliseconds until another relay may be tried */
export function nextTry(relays: readonly string[], inUse: ReadonlySet<string>): number {
  const times = withSpares(relays).filter((r) => !inUse.has(r)).map((r) => refusalOf(r)?.retryAt ?? 0);
  return times.length === 0 ? MAX_AVOID_MS : Math.max(50, Math.min(...times) - Date.now());
}
