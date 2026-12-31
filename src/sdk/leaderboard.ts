import { finalizeEvent } from 'nostr-tools/pure';
import { hexToBytes } from 'nostr-tools/utils';
import { connectionsTo } from '../shared/connections';
import { looksGenerated } from '../shared/player';
import { DEFAULT_RELAYS, isAppId } from '../shared/protocol';
import {
  cleanName, currentMonth, fits, HIDDEN_KIND, HIDDEN_LIST, SCORE_DAYS, SCORE_KIND, ScoreTable, slotOf, type Limits, type PublicScore,
} from '../shared/scores';
import { publicKeyOf } from './key';
import { Outbox } from './outbox';
import { displayName, playerAt, Players, publicKeyOfPlayer, type Best, type Player } from './players';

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
  /** Who it was, where several people play at one device: 0, 1, … Default: 0. Each has a key pair, and 0 is the one of the statistics. */
  player?: number;
  /**
   * A pseudonym. Everyone on the internet can see it, so tell players not to use their real name. If omitted, the
   * last one stays. Players who have never chosen one are called "Player 3f2a9", from the hash of their public key.
   */
  name?: string;
  board: string;
  points: number;
  seconds: number;
  /** Default: the current month, e.g. "2027-01" */
  period?: string;
  details?: Record<string, number>;
}

export interface Row extends PublicScore {
  /** Place on its board */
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
  /** Publishes a result, if it is the best one of this player. Returns whether it was published. */
  submit(result: Result): boolean;
  /** What a player is called: the pseudonym or the generated name */
  nameOf(player?: number): string;
  /** Changes the pseudonym, also on everything already published. An empty one brings the generated name back. */
  rename(name: string, player?: number): void;
  /** Reports the current state and every change, until the returned function is called. Without `board`, it is about all boards at once. */
  watch(which: { board?: string; period?: string }, onChange: (view: View) => void): () => void;
  /** Whether this browser has published anything */
  hasEntries(): boolean;
  /** Withdraws everything published from this browser. After that, `submit` does nothing until `join` is called. */
  removeAll(): void;
  /** Whether results are published */
  joined(): boolean;
  join(): void;
}

export function createLeaderboard({ app, adminKey, boards, relays = DEFAULT_RELAYS }: LeaderboardOptions): Leaderboard {
  if (!isAppId(app)) throw new Error('app: lower-case letters, digits and hyphens only');
  const owner = publicKeyOf(adminKey);
  const players = new Players(app);
  const outbox = new Outbox(relays, `cm:${app}:scores-outbox`);
  // Whatever did not get out last time, including withdrawals
  outbox.resend();

  function submit({ player = 0, name, board, points, seconds, period = currentMonth(), details = {} }: Result): boolean {
    const limits = boards[board];
    if (!limits) throw new Error(`The board "${board}" is not listed in boards`);
    const slot = slotOf(app, board, period);
    if (!joined()) return false;
    if (name !== undefined) rename(name, player);
    if (!fits(points, seconds, limits)) return false;
    const stored = players.read();
    const me = playerAt(stored, player);
    const old = me.best[slot];
    if (old && old.points >= points) return false;
    for (const [key, entry] of Object.entries(me.best)) if (entry.at < now() - SCORE_DAYS * DAY_S) delete me.best[key];
    publishBest(me, slot, { points, seconds: Math.round(seconds), details, at: old?.at ?? 0 });
    players.write(stored);
    return true;
  }

  function nameOf(player = 0): string {
    const stored = players.read();
    const existed = stored.players.length > player;
    const name = displayName(playerAt(stored, player));
    // The name must not change before the first result.
    if (!existed) players.write(stored);
    return name;
  }

  function rename(name: string, player = 0): void {
    const stored = players.read();
    const me = playerAt(stored, player);
    const pseudonym = cleanName(name);
    const next = looksGenerated(pseudonym) ? '' : pseudonym;
    if (next === me.name) return;
    me.name = next;
    for (const [slot, best] of Object.entries(me.best)) if (best.seconds !== undefined) publishBest(me, slot, best);
    players.write(stored);
  }

  /** Relays keep the entry with the latest date. */
  function publishBest(player: Player, slot: string, best: Best): void {
    const at = Math.max(now(), best.at + 1);
    player.best[slot] = { ...best, at };
    const { points, seconds, details } = best;
    publish(player, SCORE_KIND, at, [['d', slot], ['p', owner]], JSON.stringify({ name: player.name, points, seconds, details }));
  }

  function publish(player: Player, kind: number, at: number, tags: string[][], content: string): void {
    outbox.add(finalizeEvent({ kind, created_at: at, tags: [...tags, ['expiration', String(at + SCORE_DAYS * DAY_S)]], content }, hexToBytes(player.key)));
  }

  function removeAll(): void {
    const stored = players.read();
    for (const player of stored.players) {
      const author = publicKeyOfPlayer(player);
      for (const [slot, { at }] of Object.entries(player.best)) {
        const later = Math.max(now(), at + 1);
        // Not every relay obeys deletion requests. The empty version replaces the entry on those that do not.
        publish(player, SCORE_KIND, later, [['d', slot], ['p', owner]], '');
        publish(player, DELETE_KIND, later, [['a', `${SCORE_KIND}:${author}:${slot}`], ['k', String(SCORE_KIND)]], '');
      }
      player.best = {};
      player.name = '';
    }
    players.writeRest({ ...stored, left: true });
  }

  const joined = () => !players.read().left;
  const join = () => players.write({ ...players.read(), left: false });
  const hasEntries = () => players.read().players.some((p) => Object.keys(p.best).length > 0);

  function watch({ board, period = currentMonth() }: { board?: string; period?: string }, onChange: (view: View) => void): () => void {
    const slots = (board === undefined ? Object.keys(boards) : [board]).map((b) => slotOf(app, b, period));
    const table = new ScoreTable(owner);
    let state: View['state'] = 'loading';
    let redraw: ReturnType<typeof setTimeout> | undefined;

    const report = () => {
      redraw ??= setTimeout(() => {
        redraw = undefined;
        const mine = new Set(players.read().players.map(publicKeyOfPlayer));
        const count: Record<string, number> = {};
        const rows = table.scores().filter((s) => !table.isHidden(s.player) && (!boards[s.board] || fits(s.points, s.seconds, boards[s.board]!)));
        onChange({ state, rows: rows.map((s) => ({ ...s, place: (count[s.board] = (count[s.board] ?? 0) + 1), own: mine.has(s.player) })) });
      }, REDRAW_MS);
    };
    const stop = connectionsTo(relays).subscribe([
      { kinds: [SCORE_KIND], '#p': [owner], '#d': slots, limit: MAX_ROWS },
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

  return { submit, nameOf, rename, watch, hasEntries, removeAll, joined, join };
}

const now = () => Math.floor(Date.now() / 1000);
