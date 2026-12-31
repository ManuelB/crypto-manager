import { generateSecretKey, type Event } from 'nostr-tools/pure';
import { audioTypeOf, MAX_RECORDING_BYTES, piecesOf } from '../shared/feedback';
import { createSender, sealPacket } from '../shared/packet';
import { cleanBatch, cleanEvent, DEFAULT_RELAYS, isAppId, isWalletAddress, type TrackEvent, type Value } from '../shared/protocol';
import { browserVersion, device } from './device';
import { FeedbackOutbox } from './feedbackOutbox';
import { publicKeyOf } from './key';
import { Outbox } from './outbox';
import { Players } from './players';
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

export interface Feedback {
  /** What the player has written, at most 1000 characters */
  text?: string;
  /** As recorded with MediaRecorder: webm, mp4 or ogg, at most 950 KB */
  recording?: Blob;
  /** Length of the recording */
  seconds?: number;
  /** What helps to reproduce a problem: at most eight details, for example the level. Nothing about the person. */
  context?: Record<string, Value | undefined>;
}

export interface Tracker {
  /**
   * Has to be called on every start, as soon as the answer is known. Before that, and after `false`, nothing is
   * stored and nothing is sent. The first `true` creates the key pair of the player. `false` deletes everything the
   * statistics have stored in this browser. The key pair goes too, unless entries on the public leaderboard still
   * need it; to withdraw them, call `removeAll()` of the leaderboard first. Resolves when all of that is done.
   */
  consent(granted: boolean): Promise<void>;
  track(name: string, data?: Record<string, Value | undefined>): void;
  score(score: Score): void;
  /**
   * Sends what a player has written or said, encrypted like everything else. Only call it when the player has pressed
   * a button for it, and say what is sent. Adds browser, language, size of the window and whether it is a touch screen.
   * Resolves with true once the relays have everything. With false, it is stored and will be sent within a week, as
   * soon as that is possible. Throws if there is neither a text nor a suitable recording, or no consent.
   */
  feedback(feedback: Feedback): Promise<boolean>;
  /** Sends what has been collected right away. Otherwise that happens after two seconds and when leaving the page. */
  flush(): void;
}

export function createTracker({ app, adminKey, relays = DEFAULT_RELAYS }: TrackerOptions): Tracker {
  if (!isAppId(app)) throw new Error('app: lower-case letters, digits and hyphens only');
  const recipient = publicKeyOf(adminKey);
  /** `player` held a random ID before there were key pairs. */
  const keys = { player: `cm:${app}:player`, ref: `cm:${app}:ref`, outbox: `cm:${app}:outbox` };
  const players = new Players(app);
  const outbox = new Outbox(relays, keys.outbox);
  const feedbacks = new FeedbackOutbox(relays, `cm:${app}:feedback`);
  // A throwaway key for every page view: relays cannot link visits of the same player, or a visit with the leaderboard.
  const sender = createSender(generateSecretKey(), recipient);
  const session = randomId();

  let granted = false;
  let player: Uint8Array | null = null;
  let ref: string | undefined;
  let waiting: TrackEvent[] = [];
  let timer: ReturnType<typeof setInterval> | undefined;
  let collecting: ReturnType<typeof setTimeout> | undefined;
  let visibleSince: number | null = null;
  let reportActiveAfter = FIRST_ACTIVE_REPORT_S;
  let errors = 0;

  async function consent(yes: boolean): Promise<void> {
    if (!yes) {
      granted = false;
      player = null;
      waiting = [];
      clearInterval(timer);
      clearTimeout(collecting);
      outbox.discard();
      forget(keys.player);
      forget(keys.ref);
      players.forbidStats();
      return feedbacks.discard();
    }
    if (granted) return;
    granted = true;
    const { secret, known } = players.allowStats();
    player = secret;
    const returning = known || recall(keys.player) !== null;
    forget(keys.player);
    ref = affiliate();
    visibleSince = document.visibilityState === 'visible' ? Date.now() : null;
    timer = setInterval(tick, TICK_MS);
    outbox.resend();
    void feedbacks.resume();
    track('session_start', { from: referringSite(), lang: navigator.language, returning, ...device() });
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

  async function feedback({ text = '', recording, seconds = 0, context = {} }: Feedback): Promise<boolean> {
    const signer = player;
    if (!signer) throw new Error('feedback: only after consent(true)');
    const type = audioTypeOf(recording?.type);
    if (recording && (!type || recording.size > MAX_RECORDING_BYTES)) throw new Error('feedback: webm, mp4 or ogg with at most 950 KB');
    const bytes = recording && new Uint8Array(await recording.arrayBuffer());
    const id = randomId();
    const about: Record<string, Value | undefined> = {
      browser: browserVersion(), window: `${innerWidth}x${innerHeight}`, touch: matchMedia('(pointer: coarse)').matches, lang: document.documentElement.lang || navigator.language, ...context,
    };
    const pieces = piecesOf({
      id, text, recording: bytes && type ? { type, seconds, bytes } : null,
      context: Object.fromEntries(Object.entries(about).filter((d): d is [string, Value] => d[1] !== undefined)),
    }, now());
    const events: Event[] = [];
    for (const piece of pieces) {
      events.push(sealPacket({ app, s: session, p: '', ref, ...piece }, signer, recipient, sender, now()));
      await new Promise((done) => setTimeout(done)); // the game goes on in between
    }
    if (player !== signer) throw new Error('feedback: consent has been withdrawn');
    return feedbacks.add(id, events);
  }

  function flush(): void {
    clearTimeout(collecting);
    if (!player || waiting.length === 0) return;
    try {
      const batch = cleanBatch({ app, s: session, ref, ev: waiting }, '');
      waiting = [];
      if (batch) outbox.add(sealPacket(batch, player, recipient, sender, now()));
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

  return { consent, track, score, feedback, flush };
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
