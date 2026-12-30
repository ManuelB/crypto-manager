import { DEFAULT_RELAYS, isAppId } from '../../shared/protocol';

export interface Board {
  id: string;
  name: string;
  /** More points than this count as impossible */
  maxPoints: number;
  /** Shorter rounds count as impossible */
  minSeconds: number;
}

export interface AppConfig {
  id: string;
  name: string;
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
  apps: AppConfig[];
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
}

export const defaultSettings = (wallet: WalletInfo | null): Settings => ({
  v: 1,
  wallet,
  apps: [
    {
      id: 'body-move-ninja',
      name: 'Body Move Ninja',
      url: 'https://manuelb.github.io/body-move-ninja/',
      boards: [
        { id: 'arcade', name: 'Arcade', maxPoints: 15_000, minSeconds: 60 },
        { id: 'survival', name: 'Survival', maxPoints: 50_000, minSeconds: 10 },
      ],
    },
    {
      id: 'liberty-ski',
      name: 'LibertySki',
      url: 'https://manuelb.github.io/LibertySki/',
      boards: [
        { id: 'sport', name: 'Sport', maxPoints: 1_000, minSeconds: 20 },
        { id: 'easy', name: 'Easy', maxPoints: 1_000, minSeconds: 20 },
      ],
    },
  ],
  relays: [...DEFAULT_RELAYS],
  affiliate: { rate: 0.05, monthlyCap: 50, minActiveSeconds: 30 },
  network: 'baseSepolia',
  rpcUrl: '',
  bundlerUrl: '',
  pinataJwt: '',
  archives: [],
});

/** Adds fields that an older version of the app did not know. */
export function upgradeSettings(stored: Partial<Settings>): Settings {
  const base = defaultSettings(stored.wallet ?? null);
  return { ...base, ...stored, affiliate: { ...base.affiliate, ...stored.affiliate } };
}

export function checkApp(app: AppConfig): string | null {
  if (!isAppId(app.id)) return 'The ID may only contain lower-case letters, digits and hyphens.';
  if (!app.name.trim()) return 'The name is missing.';
  if (!URL.canParse(app.url)) return 'The address of the game is not valid.';
  if (app.boards.some((b) => !b.id || !(b.maxPoints > 0) || !(b.minSeconds >= 0))) return 'A board is incomplete.';
  return null;
}
