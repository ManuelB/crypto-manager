import type { Event } from 'nostr-tools/pure';
import { looksGenerated, playerId, playerName } from './player';
import { cleanText, isAppId } from './protocol';

/**
 * The public leaderboard. Unlike the statistics, these events are readable by everyone.
 *
 * An entry is an addressable Nostr event: per player key and leaderboard, relays only keep the latest version.
 * `d` names the leaderboard as "game:board:period", `p` is the owner's public key.
 */
export const SCORE_KIND = 30711;
/** List of player keys the owner has hidden, signed with the owner's key */
export const HIDDEN_KIND = 30712;
export const HIDDEN_LIST = 'hidden';
export const MAX_NAME = 20;
/** Relays may delete entries after this (NIP-40). */
export const SCORE_DAYS = 100;

const SLOT = /^([a-z][a-z0-9-]{0,39}):([A-Za-z0-9_-]{1,40}):([A-Za-z0-9-]{1,10})$/;
const FUTURE_S = 600;

export interface Limits {
  maxPoints: number;
  /** Rounds shorter than this cannot be real. */
  minSeconds: number;
}

export interface PublicScore {
  /** Public key of the player */
  player: string;
  app: string;
  board: string;
  /** Month such as "2027-01", or whatever the game uses instead */
  period: string;
  /** Pseudonym, or the generated name of players without one */
  name: string;
  points: number;
  seconds: number;
  /** Unix seconds */
  at: number;
  /** Further numbers a game wants to show, for example squats */
  details: Record<string, number>;
}

export const slotOf = (app: string, board: string, period: string): string => {
  const slot = `${app}:${board}:${period}`;
  if (!isAppId(app) || !SLOT.test(slot)) throw new Error('board and period: letters, digits and hyphens only');
  return slot;
};

export const cleanName = (name: unknown): string => (typeof name === 'string' ? cleanText([...cleanText(name)].slice(0, MAX_NAME).join('')) : '');

const month = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric', month: '2-digit' });
/** Months follow German time, like the contests. */
export const currentMonth = (): string => month.format(new Date());

export const fits = (points: number, seconds: number, { maxPoints, minSeconds }: Limits): boolean =>
  Number.isInteger(points) && points >= 0 && points <= maxPoints && seconds >= minSeconds;

const tag = (event: Event, name: string) => event.tags.find((t) => t[0] === name)?.[1] ?? '';

/** Anyone can publish entries, so every field is checked. Withdrawn entries are empty and give null as well. */
export function parseScore(event: Event): PublicScore | null {
  const slot = SLOT.exec(tag(event, 'd'));
  if (event.kind !== SCORE_KIND || !slot) return null;
  try {
    const { name, points, seconds, details } = JSON.parse(event.content);
    const clean = cleanName(name);
    if (!Number.isSafeInteger(points) || points < 0 || !Number.isFinite(seconds) || seconds < 0) return null;
    return {
      player: event.pubkey, app: slot[1]!, board: slot[2]!, period: slot[3]!, points, seconds, at: event.created_at,
      name: clean && !looksGenerated(clean) ? clean : playerName(playerId(event.pubkey)),
      details: Object.fromEntries(Object.entries(details ?? {}).filter((d): d is [string, number] => Number.isFinite(d[1])).slice(0, 8)),
    };
  } catch {
    return null;
  }
}

/** Keeps the latest version of every entry, in whatever order and however often relays deliver them. */
export class ScoreTable {
  private readonly latest = new Map<string, Event>();
  private hidden: Event | null = null;
  private readonly owner: string;

  constructor(owner: string) {
    this.owner = owner;
  }

  /** Takes an event whose signature has been verified. Returns whether it changed anything. */
  add(event: Event): boolean {
    // A date in the future could never be replaced by a real result.
    if (event.created_at > Date.now() / 1000 + FUTURE_S) return false;
    if (event.kind === HIDDEN_KIND && event.pubkey === this.owner && tag(event, 'd') === HIDDEN_LIST) {
      if (this.hidden && !isNewer(event, this.hidden)) return false;
      this.hidden = event;
      return true;
    }
    if (event.kind !== SCORE_KIND) return false;
    const key = `${event.pubkey}/${tag(event, 'd')}`;
    const old = this.latest.get(key);
    if (old && !isNewer(event, old)) return false;
    this.latest.set(key, event);
    return true;
  }

  isHidden(player: string): boolean {
    return hiddenPlayers(this.hidden).includes(player);
  }

  /** Best first. In a tie, whoever got there first is ahead. Includes hidden players. */
  scores(): PublicScore[] {
    return [...this.latest.values()].map(parseScore).filter((s) => s !== null).sort((a, b) => b.points - a.points || a.at - b.at);
  }
}

export const hiddenPlayers = (list: Event | null): string[] => (list ? list.tags.filter((t) => t[0] === 'p' && t[1]).map((t) => t[1]!) : []);

/** The rule relays use as well (NIP-01) */
const isNewer = (a: Event, b: Event) => a.created_at > b.created_at || (a.created_at === b.created_at && a.id < b.id);
