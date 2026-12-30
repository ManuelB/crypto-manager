import { bytesToHex, type Address, type Hex } from 'viem';
import type { NetworkId } from '../data/settings';

/** What an organization needs to claim donations. Nothing in it is secret. */
export interface Claim {
  recipient: Address;
  /** Certificates as DER, the one of the website first */
  chain: Hex[];
  signature: Hex;
}

export interface ClaimFile extends Claim {
  v: 1;
  network: NetworkId;
  campaign: string;
}

const PEM = /-----BEGIN CERTIFICATE-----([\sA-Za-z0-9+/=]+)-----END CERTIFICATE-----/g;
const P256_ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;
/** P-256 signatures by OpenSSL have at most 72 bytes, RSA signatures at least 256. */
const LONGEST_P256 = 72;

const decode = (base64: string): Uint8Array => {
  try {
    return Uint8Array.from(atob(base64.replace(/\s/g, '')), (c) => c.charCodeAt(0));
  } catch {
    throw new Error('The text is damaged. Copy the complete output of the command.');
  }
};

/** The command an organization runs on its server. It prints everything the page needs, but not the private key. */
export function claimCommand(text: string, domain: string): string {
  // The text comes from a chain endpoint and ends up in a shell on somebody's server.
  if (!/^[\w .:\n-]+$/.test(text) || !/^[a-z0-9.-]+$/.test(domain)) throw new Error('The chain endpoint returned an unexpected text.');
  const folder = `/etc/letsencrypt/live/${domain}`;
  return `printf '%s' '${text}' | openssl dgst -sha256 -sign ${folder}/privkey.pem | openssl base64 -A; echo
cat ${folder}/fullchain.pem`;
}

/** Reads the output of the command: the signature as base64 and the certificates as PEM. */
export function parseClaimOutput(output: string): Pick<Claim, 'chain' | 'signature'> {
  if (/PRIVATE KEY/.test(output)) {
    throw new Error('This contains your private key. Never paste it anywhere. To be safe, replace the certificate and its key now.');
  }
  const chain = [...output.matchAll(PEM)].map((m) => bytesToHex(decode(m[1]!)));
  const rest = output.replace(PEM, '').trim();
  if (chain.length === 0) throw new Error('No certificate found. Copy the complete output of the command.');
  if (!rest) throw new Error('No signature found. Copy the complete output of the command.');
  const signature = decode(rest);
  return { chain, signature: signature.length > LONGEST_P256 ? bytesToHex(signature) : fromDer(signature) };
}

/** OpenSSL packs r and s of a P-256 signature into DER. The contract wants 32 bytes each, with s in the lower half. */
function fromDer(der: Uint8Array): Hex {
  const number = (at: number): [bigint, number] => {
    const end = at + 2 + (der[at + 1] ?? 0);
    if (der[at] !== 0x02 || end > der.length) throw new Error('The signature is damaged. Copy the complete output of the command.');
    return [BigInt(bytesToHex(der.subarray(at + 2, end))), end];
  };
  const [r, next] = number(2);
  const [s] = number(next);
  const low = s > P256_ORDER / 2n ? P256_ORDER - s : s;
  return `0x${[r, low].map((n) => n.toString(16).padStart(64, '0')).join('')}`;
}

const isHex = (x: unknown): x is Hex => typeof x === 'string' && /^0x[0-9a-f]*$/i.test(x);

export function parseClaimFile(text: string): ClaimFile {
  let file: Partial<ClaimFile> | null = null;
  try {
    file = JSON.parse(text);
  } catch {
    // handled below
  }
  if (file?.v !== 1 || typeof file.campaign !== 'string' || !isHex(file.recipient) || !isHex(file.signature) || !Array.isArray(file.chain) || !file.chain.every(isHex)) {
    throw new Error('This is not a claim file.');
  }
  return file as ClaimFile;
}
