import { npubEncode } from 'nostr-tools/nip19';
import { decrypt, encrypt, getConversationKey } from 'nostr-tools/nip44';
import { finalizeEvent, getPublicKey, type Event } from 'nostr-tools/pure';
import { english, generateMnemonic, mnemonicToAccount, type HDAccount } from 'viem/accounts';
import { DEFAULT_RELAYS } from '../../shared/protocol';
import { fetchLatest, publish } from '../data/relays';
import { defaultSettings, upgradeSettings, type Settings } from '../data/settings';
import { deriveAesKey, deriveBytes, fromBase64, fromHex, open, seal, toBase64, toHex, type Bytes } from './keys';
import { createPasskey, usePasskey, type Passkey } from './passkey';

/** Replaceable app data as in NIP-78 */
const APP_DATA_KIND = 30078;
const KEYRING = 'crypto-manager/keyring';
const SETTINGS = 'crypto-manager/settings';

/** Keyring and settings are always stored here, so a new device can find them. */
const HOME_RELAYS: string[] = import.meta.env.VITE_RELAYS?.split(',') ?? DEFAULT_RELAYS;

/** Lives in memory only. After reloading the page you have to sign in again. */
export interface Session {
  inboxKey: Bytes;
  /** Public key, hexadecimal */
  publicKey: string;
  /** The same key in the notation for the SDK */
  npub: string;
  /** The passkey of this session, or null after signing in with recovery words */
  passkeyId: string | null;
}

export class IdentityError extends Error {}

export interface NewIdentity {
  words: string;
  passkey: Required<Passkey>;
}

export async function prepareIdentity(): Promise<NewIdentity> {
  return { passkey: await createPasskey('Crypto Manager'), words: generateMnemonic(english) };
}

/** Call this only after the recovery words have been written down. */
export async function completeIdentity({ words, passkey }: NewIdentity): Promise<{ session: Session; settings: Settings }> {
  const account = recoveryAccount(words);
  const session = createSession(await inboxKeyOf(account), passkey.id);
  const settings = defaultSettings({
    firstPublicKey: passkey.publicKey,
    recoveryAddress: account.address,
    passkeys: [{ id: passkey.id, publicKey: passkey.publicKey }],
  });
  if (import.meta.env.VITE_RELAYS) settings.relays = [...HOME_RELAYS];
  await storeKeyring(session, passkey, settings);
  await saveSettings(session, settings);
  return { session, settings };
}

export async function unlock(): Promise<{ session: Session; settings: Settings }> {
  const passkey = await usePasskey();
  const { locator, box } = await unlocker(passkey.prf);
  const event = readCache(cacheKey(locator)) ?? await fetchLatest(HOME_RELAYS, {
    kinds: [APP_DATA_KIND], authors: [getPublicKey(locator)], '#d': [KEYRING],
  });
  if (!event) {
    throw new IdentityError('No data was found for this passkey. Sign in with your recovery words, or check your internet connection.');
  }
  const { inboxKey } = await open<{ inboxKey: string }>(box, fromBase64(event.content));
  const session = createSession(fromHex(inboxKey), passkey.id);
  return { session, settings: await loadSettings(session) };
}

export async function unlockWithWords(words: string): Promise<{ session: Session; settings: Settings }> {
  const session = createSession(await inboxKeyOf(recoveryAccount(words)), null);
  return { session, settings: await loadSettings(session) };
}

/** Creates another passkey that opens the same data. It can pay only after it has been authorized for the wallet. */
export async function addPasskey(session: Session, settings: Settings): Promise<{ session: Session; settings: Settings }> {
  const passkey = await createPasskey('Crypto Manager');
  await storeKeyring(session, passkey, settings);
  const known = { id: passkey.id, publicKey: passkey.publicKey };
  const wallet = settings.wallet && { ...settings.wallet, passkeys: [...settings.wallet.passkeys, known] };
  const next = { ...settings, wallet };
  await saveSettings(session, next);
  return { session: session.passkeyId ? session : { ...session, passkeyId: passkey.id }, settings: next };
}

const settingsKey = (session: Session) => `cm:settings:${session.publicKey}`;

export async function saveSettings(session: Session, settings: Settings): Promise<void> {
  const key = settingsKey(session);
  const event = finalizeEvent({
    kind: APP_DATA_KIND,
    // A relay keeps the latest version. Two changes within the same second therefore need different times.
    created_at: Math.max(now(), (readCache(key)?.created_at ?? 0) + 1),
    tags: [['d', SETTINGS]],
    content: encrypt(JSON.stringify(settings), getConversationKey(session.inboxKey, session.publicKey)),
  }, session.inboxKey);
  localStorage.setItem(key, JSON.stringify(event));
  await publish(homeRelays(settings), event);
}

async function loadSettings(session: Session): Promise<Settings> {
  const cached = readCache(settingsKey(session));
  const remote = await fetchLatest(HOME_RELAYS, { kinds: [APP_DATA_KIND], authors: [session.publicKey], '#d': [SETTINGS] });
  const newest = !cached || (remote && remote.created_at > cached.created_at) ? remote : cached;
  if (!newest) return defaultSettings(null);
  // The next change must be newer than this version, even if the clock of this device is slow.
  localStorage.setItem(settingsKey(session), JSON.stringify(newest));
  return upgradeSettings(JSON.parse(decrypt(newest.content, getConversationKey(session.inboxKey, session.publicKey))));
}

/** This address co-owns the wallet. The words also open it in any other wallet app. */
export function recoveryAccount(words: string): HDAccount {
  try {
    return mnemonicToAccount(words.trim().toLowerCase().split(/\s+/).join(' '));
  } catch {
    throw new IdentityError('These recovery words are not valid. Check spelling and order.');
  }
}

async function inboxKeyOf(account: HDAccount): Promise<Bytes> {
  const { privateKey } = account.getHdKey();
  return deriveBytes(new Uint8Array(privateKey!), 'inbox');
}

async function storeKeyring(session: Session, passkey: Passkey, settings: Settings): Promise<void> {
  const { locator, box } = await unlocker(passkey.prf);
  const event = finalizeEvent({
    kind: APP_DATA_KIND,
    created_at: now(),
    tags: [['d', KEYRING]],
    content: toBase64(await seal(box, { inboxKey: toHex(session.inboxKey) })),
  }, locator);
  localStorage.setItem(cacheKey(locator), JSON.stringify(event));
  await publish(homeRelays(settings), event);
}

async function unlocker(prf: Bytes) {
  return { locator: await deriveBytes(prf, 'keyring/locator'), box: await deriveAesKey(prf, 'keyring/box') };
}

function createSession(inboxKey: Bytes, passkeyId: string | null): Session {
  const publicKey = getPublicKey(inboxKey);
  return { inboxKey, publicKey, npub: npubEncode(publicKey), passkeyId };
}

const homeRelays = (settings: Settings) => [...new Set([...HOME_RELAYS, ...settings.relays])];
const cacheKey = (locator: Bytes) => `cm:keyring:${getPublicKey(locator)}`;
const now = () => Math.floor(Date.now() / 1000);

function readCache(key: string): Event | null {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
}
