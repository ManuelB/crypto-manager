import { finalizeEvent, generateSecretKey, getPublicKey } from 'nostr-tools/pure';
import { bytesToHex, hexToBytes } from 'nostr-tools/utils';
import { listen } from '../shared/listen';
import { DEFAULT_RELAYS, isAppId } from '../shared/protocol';
import {
  cleanName, currentMonth, fits, HIDDEN_KIND, HIDDEN_LIST, SCORE_DAYS, SCORE_KIND, ScoreTable, slotOf, type Limits, type PublicScore,
} from '../shared/scores';
import { publicKeyOf } from './key';
import { Outbox } from './outbox';
import { forget, recall, remember } from './storage';

const DAY_S = 86_400;
const DELETE_KIND = 5;
const REDRAW_MS = 100;
const GIVE_UP_MS = 8_000;
const MAX_ROWS = 500;

export interface LeaderboardOptions {
  /** ID of the game, e.g. "my-game" */
  app: string;
  /** Public key from Crypto Manager (npub…). Its owner can hide entries. */
  adminKey: string;
  /** Limits per board. Entries outside of them are neither published nor shown. */
  boards: Record<string, Limits>;
  relays?: readonly string[];
}

export interface Result {
  /** A pseudonym. Everyone on the internet can see it, so tell players not to use their real name. */
  name: string;
  board: string;
  points: number;
  seconds: number;
  /** Default: the current month, e.g. "2027-01" */
  period?: string;
  details?: Record<string, number>;
}

export interface Row extends PublicScore {
  place: number;
  /** Published from this browser */
  own: boolean;
}

export interface View {
  /** "offline" if no relay has answered within eight seconds. It keeps trying. */
  state: 'loading' | 'ready' | 'offline';
  rows: Row[];
}

export interface Leaderboard {
  /** Publishes a result, if it is the best one under this name. Returns whether it was published. */
  submit(result: Result): boolean;
  /** Reports the current state and every change, until the returned function is called. */
  watch(which: { board: string; period?: string }, onChange: (view: View) => void): () => void;
  /** Whether this browser has published anything */
  hasEntries(): boolean;
  /** Withdraws everything published from this browser and forgets the keys. */
  removeAll(): void;
}

interface Player {
  /** Secret key, hexadecimal. Every pseudonym has its own. */
  key: string;
  best: Record<string, { points: number; at: number }>;
}

export function createLeaderboard({ app, adminKey, boards, relays = DEFAULT_RELAYS }: LeaderboardOptions): Leaderboard {
  if (!isAppId(app)) throw new Error('app: lower-case letters, digits and hyphens only');
  const owner = publicKeyOf(adminKey);
  const storageKey = `cm:${app}:players`;
  const outbox = new Outbox(relays, `cm:${app}:scores-outbox`);
  let players = recall<Record<string, Player>>(storageKey) ?? {};
  // Whatever did not get out last time, including withdrawals
  outbox.resend();

  function submit({ name, board, points, seconds, period = currentMonth(), details = {} }: Result): boolean {
    const pseudonym = cleanName(name);
    if (!pseudonym) throw new Error('A pseudonym is needed');
    const limits = boards[board];
    if (!limits) throw new Error(`The board "${board}" is not listed in boards`);
    if (!fits(points, seconds, limits)) return false;
    const slot = slotOf(app, board, period);
    const player = (players[pseudonym.toLowerCase()] ??= { key: bytesToHex(generateSecretKey()), best: {} });
    const old = player.best[slot];
    if (old && old.points >= points) return false;
    // Relays keep the entry with the latest date.
    const at = Math.max(now(), (old?.at ?? 0) + 1);
    publish(player, SCORE_KIND, at, [['d', slot], ['p', owner]], JSON.stringify({ name: pseudonym, points, seconds: Math.round(seconds), details }));
    player.best[slot] = { points, at };
    for (const [key, entry] of Object.entries(player.best)) if (entry.at < now() - SCORE_DAYS * DAY_S) delete player.best[key];
    remember(storageKey, players);
    return true;
  }

  function publish(player: Player, kind: number, at: number, tags: string[][], content: string): void {
    outbox.add(finalizeEvent({ kind, created_at: at, tags: [...tags, ['expiration', String(at + SCORE_DAYS * DAY_S)]], content }, hexToBytes(player.key)));
  }

  function removeAll(): void {
    for (const player of Object.values(players)) {
      const author = getPublicKey(hexToBytes(player.key));
      for (const [slot, { at }] of Object.entries(player.best)) {
        const later = Math.max(now(), at + 1);
        // Not every relay obeys deletion requests. The empty version replaces the entry on those that do not.
        publish(player, SCORE_KIND, later, [['d', slot], ['p', owner]], '');
        publish(player, DELETE_KIND, later, [['a', `${SCORE_KIND}:${author}:${slot}`], ['k', String(SCORE_KIND)]], '');
      }
    }
    players = {};
    forget(storageKey);
  }

  function watch({ board, period = currentMonth() }: { board: string; period?: string }, onChange: (view: View) => void): () => void {
    const slot = slotOf(app, board, period);
    const limits = boards[board];
    const table = new ScoreTable(owner);
    let state: View['state'] = 'loading';
    let redraw: ReturnType<typeof setTimeout> | undefined;

    const report = () => {
      redraw ??= setTimeout(() => {
        redraw = undefined;
        const mine = new Set(Object.values(players).map((p) => getPublicKey(hexToBytes(p.key))));
        const rows = table.scores().filter((s) => !table.isHidden(s.player) && (!limits || fits(s.points, s.seconds, limits)));
        onChange({ state, rows: rows.map((s, i) => ({ ...s, place: i + 1, own: mine.has(s.player) })) });
      }, REDRAW_MS);
    };
    const stop = listen(relays, [
      { kinds: [SCORE_KIND], '#p': [owner], '#d': [slot], limit: MAX_ROWS },
      { kinds: [HIDDEN_KIND], authors: [owner], '#d': [HIDDEN_LIST], limit: 1 },
    ], (event) => { if (table.add(event)) report(); }, () => {
      if (state === 'ready') return;
      state = 'ready';
      report();
    });
    const patience = setTimeout(() => {
      if (state !== 'loading') return;
      state = 'offline';
      report();
    }, GIVE_UP_MS);

    return () => {
      stop();
      clearTimeout(patience);
      clearTimeout(redraw);
    };
  }

  return { submit, watch, hasEntries: () => Object.keys(players).length > 0, removeAll };
}

const now = () => Math.floor(Date.now() / 1000);
