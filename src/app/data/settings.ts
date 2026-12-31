import { DEFAULT_RELAYS, isAppId, RETENTION_DAYS } from '../../shared/protocol';

export interface Board {
  id: string;
  name: string;
  /** More points than this count as impossible. null = no limit */
  maxPoints: number | null;
  /** Shorter rounds count as impossible */
  minSeconds: number;
}

export interface AppConfig {
  id: string;
  name: string;
  /** Only needed for affiliate links. Empty = not known */
  url: string;
  boards: Board[];
}

export type NetworkId = 'baseSepolia' | 'base';

/** What it takes to talk to the chain */
export type Access = Pick<Settings, 'network' | 'rpcUrl' | 'bundlerUrl'>;

export interface KnownPasskey {
  id: string;
  publicKey: `0x${string}`;
}

/** The address of the wallet follows from these values. None of them is secret. */
export interface WalletInfo {
  /** The first passkey and the address of the recovery words. Both are owners from the start. */
  firstPublicKey: `0x${string}`;
  recoveryAddress: `0x${string}`;
  /** All known passkeys. Whether one is authorized for the wallet is recorded on the chain. */
  passkeys: KnownPasskey[];
}

export interface ArchiveRecord {
  period: string;
  cid: string;
  events: number;
  createdAt: number;
  pinned: boolean;
}

export interface Settings {
  v: 1;
  wallet: WalletInfo | null;
  /** Names, addresses and limits. Games appear by themselves and do not have to be listed here, see gamesOf. */
  apps: AppConfig[];
  /** Games whose data is ignored */
  hiddenApps: string[];
  relays: string[];
  affiliate: {
    /** Euros per visitor who really played */
    rate: number;
    /** At most this many euros per affiliate and month */
    monthlyCap: number;
    /** A visitor must have been active this long */
    minActiveSeconds: number;
  };
  network: NetworkId;
  /** Empty = public endpoint */
  rpcUrl: string;
  bundlerUrl: string;
  pinataJwt: string;
  archives: ArchiveRecord[];
  /** Feedback that has been dealt with: ID and time. Forgotten together with the feedback, see markFeedback. */
  feedbackDone: Record<string, number>;
}

export const defaultSettings = (wallet: WalletInfo | null): Settings => ({
  v: 1,
  wallet,
  apps: [],
  hiddenApps: [],
  relays: [...DEFAULT_RELAYS],
  affiliate: { rate: 0.05, monthlyCap: 50, minActiveSeconds: 30 },
  network: 'baseSepolia',
  rpcUrl: '',
  bundlerUrl: '',
  pinataJwt: '',
  archives: [],
  feedbackDone: {},
});

/** Adds fields that an older version of the app did not know. */
export function upgradeSettings(stored: Partial<Settings>): Settings {
  const base = defaultSettings(stored.wallet ?? null);
  return { ...base, ...stored, affiliate: { ...base.affiliate, ...stored.affiliate } };
}

const MAX_DONE = 1000;
/** The settings have to stay small enough for the relays, so what is too old to be shown is dropped. */
export function markFeedback(marked: Record<string, number>, list: readonly { id: string; at: number }[], done: boolean): Record<string, number> {
  const next = new Map(Object.entries(marked));
  for (const { id, at } of list) if (done) next.set(id, at); else next.delete(id);
  const oldest = Date.now() / 1000 - RETENTION_DAYS * 86_400;
  return Object.fromEntries([...next].filter(([, at]) => at > oldest).sort((a, b) => b[1] - a[1]).slice(0, MAX_DONE));
}

export function checkApp(app: AppConfig): string | null {
  if (!isAppId(app.id)) return 'The ID may only contain lower-case letters, digits and hyphens.';
  if (!app.name.trim()) return 'The name is missing.';
  if (app.url && !/^https?:/.test(URL.parse(app.url)?.protocol ?? '')) return `The address of ${app.name} is not valid.`;
  if (app.boards.some((b) => !b.id || !b.name.trim() || (b.maxPoints !== null && !(b.maxPoints > 0)) || !(b.minSeconds >= 0))) return `A leaderboard of ${app.name} is incomplete.`;
  return null;
}
