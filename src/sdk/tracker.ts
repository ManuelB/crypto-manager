import { encrypt, getConversationKey } from 'nostr-tools/nip44';
import { finalizeEvent, generateSecretKey } from 'nostr-tools/pure';
import {
  cleanBatch, cleanEvent, DEFAULT_RELAYS, isAppId, isWalletAddress, RETENTION_DAYS, TRACK_KIND,
  type Batch, type TrackEvent, type Value,
} from '../shared/protocol';
import { device } from './device';
import { publicKeyOf } from './key';
import { Outbox } from './outbox';
import { forget, recall, remember } from './storage';

const DAY_S = 86_400;
const TICK_MS = 10_000;
/** Events are sent this soon, together with others that follow at once. */
const COLLECT_MS = 2_000;
const MAX_ERRORS = 5;
const REF_DAYS = 30;
/** The first report comes early, because it decides whether a referred visit counts. */
const FIRST_ACTIVE_REPORT_S = 30;
const NEXT_ACTIVE_REPORT_S = 300;

export interface TrackerOptions {
  /** ID of the game, e.g. "my-game" */
  app: string;
  /** Public key from Crypto Manager (npub…). Only its owner can read the data. */
  adminKey: string;
  relays?: readonly string[];
}

export interface Score {
  /** Board, e.g. game mode or level. Points are only compared within one board. */
  board: string;
  points: number;
  /** Length of the round. Helps to spot impossible results. */
  seconds: number;
  nickname?: string;
  /** Base address a prize should go to. For children, that of a parent. */
  wallet?: string;
}

export interface Tracker {
  /**
   * Has to be called on every start, as soon as the answer is known. Before that, and after `false`, nothing is
   * stored and nothing is sent; `false` also deletes everything the SDK has stored in this browser.
   */
  consent(granted: boolean): void;
  track(name: string, data?: Record<string, Value | undefined>): void;
  score(score: Score): void;
  /** Sends what has been collected right away. Otherwise that happens after two seconds and when leaving the page. */
  flush(): void;
}

export function createTracker({ app, adminKey, relays = DEFAULT_RELAYS }: TrackerOptions): Tracker {
  if (!isAppId(app)) throw new Error('app: lower-case letters, digits and hyphens only');
  const recipient = publicKeyOf(adminKey);
  const keys = { player: `cm:${app}:player`, ref: `cm:${app}:ref`, outbox: `cm:${app}:outbox` };
  const outbox = new Outbox(relays, keys.outbox);
  // A new key for every page view: relays cannot link visits of the same person.
  const secret = generateSecretKey();
  const conversation = getConversationKey(secret, recipient);
  const session = randomId();

  let granted = false;
  let player = '';
  let ref: string | undefined;
  let waiting: TrackEvent[] = [];
  let timer: ReturnType<typeof setInterval> | undefined;
  let collecting: ReturnType<typeof setTimeout> | undefined;
  let visibleSince: number | null = null;
  let reportActiveAfter = FIRST_ACTIVE_REPORT_S;
  let errors = 0;

  function consent(yes: boolean): void {
    if (!yes) {
      granted = false;
      waiting = [];
      clearInterval(timer);
      clearTimeout(collecting);
      outbox.discard();
      forget(keys.player);
      forget(keys.ref);
      return;
    }
    if (granted) return;
    granted = true;
    const known = recall<string>(keys.player);
    player = known ?? randomId();
    remember(keys.player, player);
    ref = affiliate();
    visibleSince = document.visibilityState === 'visible' ? Date.now() : null;
    timer = setInterval(tick, TICK_MS);
    outbox.resend();
    track('session_start', { from: referringSite(), lang: navigator.language, returning: Boolean(known), ...device() });
  }

  function tick(): void {
    if (activeSeconds() >= reportActiveAfter) {
      reportActiveTime();
      reportActiveAfter = NEXT_ACTIVE_REPORT_S;
    }
    flush();
  }

  function track(name: string, data: Record<string, Value | undefined> = {}): void {
    if (!granted) return;
    const event = cleanEvent({ n: name, t: now(), d: data });
    if (event) {
      waiting.push(event);
      clearTimeout(collecting);
      collecting = setTimeout(flush, COLLECT_MS);
    } else console.warn(`Crypto Manager: event "${name}" has an invalid format`);
  }

  function score({ board, points, seconds, nickname, wallet }: Score): void {
    track('score', { board, points, seconds, nickname, wallet: isWalletAddress(wallet) ? wallet : undefined });
    flush();
  }

  function flush(): void {
    clearTimeout(collecting);
    if (!granted || waiting.length === 0) return;
    try {
      const batch: Batch | null = cleanBatch({ v: 1, app, s: session, p: player, ref, ev: waiting });
      waiting = [];
      if (!batch) return;
      const at = now();
      outbox.add(finalizeEvent({
        kind: TRACK_KIND,
        created_at: at,
        tags: [['p', recipient], ['expiration', String(at + RETENTION_DAYS * DAY_S)]],
        content: encrypt(JSON.stringify(batch), conversation),
      }, secret));
    } catch (error) {
      console.warn('Crypto Manager:', error);
    }
  }

  const activeSeconds = () => (visibleSince === null ? 0 : Math.round((Date.now() - visibleSince) / 1000));

  /** Reports how long the page has been visible since the last report. */
  function reportActiveTime(): void {
    const seconds = activeSeconds();
    if (seconds > 0) track('active', { seconds });
    visibleSince = visibleSince === null ? null : Date.now();
  }

  document.addEventListener('visibilitychange', () => {
    if (!granted) return;
    if (document.visibilityState === 'visible') {
      visibleSince = Date.now();
      return;
    }
    // When the page closes, this is the last chance. What does not get out follows on the next visit.
    reportActiveTime();
    visibleSince = null;
    flush();
  });

  /** Only the type and the line of code. Messages can contain anything, even names. */
  function reportError(error: unknown, at: string): void {
    if (granted && errors++ < MAX_ERRORS) track('error', { type: error instanceof Error ? error.name : 'unknown', at });
  }
  addEventListener('error', (e) => reportError(e.error, e.filename ? `${e.filename.split(/[?#]/)[0]!.split('/').pop()}:${e.lineno}` : 'unknown'));
  addEventListener('unhandledrejection', (e) => reportError(e.reason, 'promise'));

  /** The last affiliate link counts, for 30 days. */
  function affiliate(): string | undefined {
    const fromLink = new URLSearchParams(location.search).get('ref');
    if (isWalletAddress(fromLink)) {
      remember(keys.ref, { ref: fromLink, until: now() + REF_DAYS * DAY_S });
      return fromLink;
    }
    const stored = recall<{ ref: string; until: number }>(keys.ref);
    return stored && stored.until > now() && isWalletAddress(stored.ref) ? stored.ref : undefined;
  }

  return { consent, track, score, flush };
}

/** Only the name of the website, never the full address. */
function referringSite(): string | undefined {
  try {
    const { host } = new URL(document.referrer);
    return host === location.host ? undefined : host;
  } catch {
    return undefined;
  }
}

const now = () => Math.floor(Date.now() / 1000);

function randomId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(12)), (b) => b.toString(16).padStart(2, '0')).join('');
}
