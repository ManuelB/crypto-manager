import type { Event } from 'nostr-tools/pure';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { playerId, playerName } from '../shared/player';
import { archiveName, createArchive, pinToIpfs } from './data/archive';
import { follow, type RelayReport } from './data/relays';
import { usePublicScores, type PublicScores } from './data/publicScores';
import type { AppConfig, Settings } from './data/settings';
import { mergeEntries, Store, type Entry } from './data/store';
import { saveSettings, type Session } from './identity/identity';
import { feedbacksOf, type Feedback } from './analytics/feedback';
import { gamesOf, type Seen } from './analytics/games';
import { monthRange } from './analytics/time';
import { download } from './download';
import { messageOf } from './errors';

interface AppState {
  session: Session;
  setSession(session: Session): void;
  settings: Settings;
  /** Applies changes at once and stores them encrypted on the relays. */
  updateSettings(change: Partial<Settings>): Promise<void>;
  /** Applies settings that have already been stored. */
  adoptSettings(settings: Settings): void;
  store: Store | null;
  /** Statistics, without those of hidden games */
  entries: Entry[];
  /** Newest first, without that of hidden games */
  feedbacks: Feedback[];
  /** Every game that has sent something, unless hidden */
  games: AppConfig[];
  publicScores: PublicScores;
  /** What a player from the statistics is called: as on the public leaderboard, where the same key pair signs */
  nameOf(player: string): string;
  /** Number of relays that push new data right now */
  live: number;
  syncing: boolean;
  syncError: string | null;
  relayReports: RelayReport[];
  sync(full?: boolean): Promise<void>;
  reloadEntries(): Promise<void>;
  /** Saves the packets of a month and returns the reference that goes on the chain with the payment. */
  archive(period: string): Promise<string>;
  signOut(): void;
}

/** New packets are processed together at this interval, so a rush of players does not redraw the page for each one. */
const COLLECT_MS = 200;
const CATCH_UP_MS = 1_000;

const Context = createContext<AppState | null>(null);

export function useApp(): AppState {
  const state = useContext(Context);
  if (!state) throw new Error('useApp outside of AppProvider');
  return state;
}

interface Props {
  initial: { session: Session; settings: Settings };
  onSignOut(): void;
  children: ReactNode;
}

export function AppProvider({ initial, onSignOut, children }: Props) {
  const [session, setSession] = useState(initial.session);
  const [settings, setSettings] = useState(initial.settings);
  const current = useRef(settings);
  const [store, setStore] = useState<Store | null>(null);
  const [entries, setEntries] = useState<Entry[]>([]);
  const [live, setLive] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [relayReports, setRelayReports] = useState<RelayReport[]>([]);

  const adoptSettings = useCallback((next: Settings) => {
    current.current = next;
    setSettings(next);
  }, []);

  const updateSettings = useCallback(async (change: Partial<Settings>) => {
    adoptSettings({ ...current.current, ...change });
    await saveSettings(session, current.current);
  }, [session, adoptSettings]);

  useEffect(() => {
    let opened: Store | null = null;
    let cancelled = false;
    void Store.open(initial.session).then((s) => {
      if (cancelled) return s.close();
      opened = s;
      setStore(s);
    });
    return () => {
      cancelled = true;
      opened?.close();
    };
  }, [initial.session]);

  const reloadEntries = useCallback(async () => {
    if (!store) return;
    const stored = await store.entries();
    // Merged, because live packets may have arrived while reading.
    setEntries((old) => mergeEntries(old, stored));
  }, [store]);

  const running = useRef<Promise<void> | null>(null);
  const sync = useCallback((full = false) => {
    if (!store) return Promise.resolve();
    // Whoever asks for a sync while one is running waits for that one.
    running.current ??= (async () => {
      setSyncing(true);
      setSyncError(null);
      try {
        const reports = await store.sync(current.current.relays, full);
        setRelayReports(reports);
        if (reports.every((r) => r.error)) setSyncError('No relay answered completely. You see the last known state.');
        await reloadEntries();
      } catch (error) {
        setSyncError(messageOf(error));
      } finally {
        setSyncing(false);
        running.current = null;
      }
    })();
    return running.current;
  }, [store, reloadEntries]);

  useEffect(() => {
    void reloadEntries().then(() => sync());
  }, [reloadEntries, sync]);

  const { relays } = settings;
  useEffect(() => {
    if (!store) return;
    let waiting: Event[] = [];
    let collecting: ReturnType<typeof setTimeout> | undefined;
    let catchingUp: ReturnType<typeof setTimeout> | undefined;
    const process = async () => {
      collecting = undefined;
      const events = waiting;
      waiting = [];
      try {
        const added = await store.add(events);
        setEntries((old) => mergeEntries(old, added));
      } catch (error) {
        setSyncError(messageOf(error));
      }
    };
    const stop = follow(relays, store.filter, {
      onEvent(event) {
        waiting.push(event);
        collecting ??= setTimeout(process, COLLECT_MS);
      },
      onStatus: setLive,
      onConnected() {
        clearTimeout(catchingUp);
        // A sync that is already running may have read this relay before it was ready.
        catchingUp = setTimeout(() => void Promise.resolve(running.current).then(() => sync()), CATCH_UP_MS);
      },
    });
    return () => {
      stop();
      clearTimeout(collecting);
      clearTimeout(catchingUp);
      setLive(0);
    };
  }, [store, relays, sync]);

  const archive = useCallback(async (period: string) => {
    if (!store) throw new Error('The storage is not ready yet.');
    const { from, to } = monthRange(period);
    const file = await createArchive(period, await store.rawBetween(from, to));
    const { pinataJwt } = current.current;
    const cid = pinataJwt ? await pinToIpfs(file, pinataJwt) : file.cid;
    // Without pinning, this is the only place the file exists, so it has to go to the disk.
    if (!pinataJwt) download(file.file, archiveName(period));
    const record = { period, cid, events: file.events, createdAt: Math.floor(Date.now() / 1000), pinned: Boolean(pinataJwt) };
    await updateSettings({ archives: [record, ...current.current.archives.filter((a) => a.cid !== cid)] });
    return cid;
  }, [store, updateSettings]);

  const publicScores = usePublicScores(session.publicKey, relays);
  const names = useMemo(() => new Map(publicScores.scores.map((s) => [playerId(s.player), s.name])), [publicScores]);
  const nameOf = useCallback((player: string) => names.get(player) ?? playerName(player), [names]);
  const { apps, hiddenApps } = settings;
  const visible = useMemo(() => (hiddenApps.length === 0 ? entries : entries.filter((e) => !hiddenApps.includes(e.batch.app))), [entries, hiddenApps]);
  const shown = useMemo(() => visible.filter((e) => !e.batch.fb), [visible]);
  const feedbacks = useMemo(() => feedbacksOf(visible), [visible]);
  const games = useMemo(() => gamesOf(apps, seenIn(visible, publicScores), hiddenApps), [apps, visible, publicScores, hiddenApps]);

  const value = useMemo<AppState>(() => ({
    session, setSession, settings, updateSettings, adoptSettings, store, entries: shown, feedbacks, games, publicScores, nameOf, live, syncing, syncError, relayReports, sync, reloadEntries,
    archive, signOut: onSignOut,
  }), [session, settings, updateSettings, adoptSettings, store, shown, feedbacks, games, publicScores, nameOf, live, syncing, syncError, relayReports, sync, reloadEntries, archive, onSignOut]);

  return <Context.Provider value={value}>{children}</Context.Provider>;
}

function* seenIn(entries: Entry[], { scores }: PublicScores): Generator<Seen> {
  for (const { batch } of entries) {
    yield { app: batch.app };
    for (const { n, d } of batch.ev) if (n === 'score' && typeof d.board === 'string') yield { app: batch.app, board: d.board };
  }
  yield* scores;
}

/**
 * Fetches the latest state when a payout is opened. Returns the reason why paying is not allowed yet:
 * with data missing, the money would go to the wrong person.
 */
export function useFreshData(): string | null {
  const { store, sync, syncing, syncError } = useApp();
  const [fresh, setFresh] = useState(false);
  useEffect(() => {
    if (store) void sync().then(() => setFresh(true));
  }, [store, sync]);
  return !fresh || syncing ? 'Fetching the latest data …' : syncError;
}
