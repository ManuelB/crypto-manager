import { PRF_INPUT, toHex, type Bytes } from './keys';

export interface Passkey {
  /** ID of the passkey, base64url */
  id: string;
  /** x and y of the P-256 key, 64 bytes. Only known at creation. */
  publicKey?: `0x${string}`;
  /** Secret that only this passkey can compute, and only for this website */
  prf: Bytes;
}

export class PasskeyError extends Error {}

const prfExtension = { prf: { eval: { first: PRF_INPUT } } } as AuthenticationExtensionsClientInputs;
const challenge = () => crypto.getRandomValues(new Uint8Array(32));

export async function createPasskey(label: string): Promise<Required<Passkey>> {
  const credential = await ask(() => navigator.credentials.create({
    publicKey: {
      challenge: challenge(),
      rp: { id: location.hostname, name: 'Crypto Manager' },
      user: { id: crypto.getRandomValues(new Uint8Array(16)), name: label, displayName: label },
      // P-256 only: Base verifies this signature natively.
      pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
      authenticatorSelection: { residentKey: 'required', userVerification: 'required' },
      extensions: prfExtension,
    },
  }));
  const spki = (credential.response as AuthenticatorAttestationResponse).getPublicKey();
  if (!spki) throw new PasskeyError('The browser does not reveal the public key of the passkey.');
  const publicKey = toHex(new Uint8Array(spki).slice(-64));

  // Some devices return the secret at creation, the others only when signing in.
  const prf = prfResult(credential) ?? (await usePasskey(credential.id)).prf;
  return { id: credential.id, publicKey, prf };
}

/** Without `id` the browser offers all passkeys of this website. */
export async function usePasskey(id?: string): Promise<Passkey> {
  const credential = await ask(() => navigator.credentials.get({
    publicKey: {
      challenge: challenge(),
      rpId: location.hostname,
      userVerification: 'required',
      allowCredentials: id ? [{ type: 'public-key', id: fromBase64Url(id) }] : [],
      extensions: prfExtension,
    },
  }));
  const prf = prfResult(credential);
  if (!prf) {
    throw new PasskeyError(
      'This passkey cannot encrypt data (the PRF extension is missing). Use a passkey from Google Password Manager, iCloud Keychain or an up-to-date Windows 11.',
    );
  }
  return { id: credential.id, prf };
}

async function ask(request: () => Promise<Credential | null>): Promise<PublicKeyCredential> {
  if (!window.PublicKeyCredential) throw new PasskeyError('This browser does not support passkeys.');
  try {
    const credential = await request();
    if (credential instanceof PublicKeyCredential) return credential;
  } catch (error) {
    if (!(error instanceof DOMException) || error.name !== 'NotAllowedError') throw error;
  }
  throw new PasskeyError('The passkey was not confirmed.');
}

function prfResult(credential: PublicKeyCredential): Bytes | null {
  const first = credential.getClientExtensionResults().prf?.results?.first;
  if (!first) return null;
  return new Uint8Array(first instanceof ArrayBuffer ? first : first.buffer.slice(first.byteOffset, first.byteOffset + first.byteLength) as ArrayBuffer);
}

function fromBase64Url(text: string): Bytes {
  return Uint8Array.from(atob(text.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
}
