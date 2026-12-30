import { createHash, generateKeyPairSync, sign, type KeyObject } from 'node:crypto';
import { concatHex, toHex, type Hex } from 'viem';

/** Builds certificates by hand, including ones no real certificate authority would issue. */
export interface CertificateOptions {
  key: KeyPair;
  issuer: KeyPair;
  names?: string[];
  ca?: boolean;
  pathLength?: number;
  /** Second byte of the key usage: 0x04 signs certificates, 0x80 signs data */
  usage?: number;
  /** Purposes, null leaves the extension out */
  purposes?: string[] | null;
  from?: Date;
  to?: Date;
  /** More extensions: [OID, critical] */
  extra?: [string, boolean][];
  algorithm?: 'sha256' | 'sha384';
}

export interface KeyPair {
  publicKey: KeyObject;
  privateKey: KeyObject;
}

const SERVER = '2b06010505070301';
const EMAIL = '2b06010505070304';
export const PURPOSES = { SERVER, EMAIL };

export const rsaKey = (bits = 2048): KeyPair => generateKeyPairSync('rsa', { modulusLength: bits });
export const ecKey = (curve = 'P-256'): KeyPair => generateKeyPairSync('ec', { namedCurve: curve });

function der(tag: number, ...parts: (Buffer | string)[]): Buffer {
  const content = Buffer.concat(parts.map((p) => (typeof p === 'string' ? Buffer.from(p, 'hex') : p)));
  const n = content.length;
  const length = n < 0x80 ? [n] : n < 0x100 ? [0x81, n] : [0x82, n >> 8, n & 0xff];
  return Buffer.concat([Buffer.from([tag, ...length]), content]);
}

const sequence = (...parts: (Buffer | string)[]) => der(0x30, ...parts);
const extension = (oid: string, value: Buffer, critical = false) => sequence(der(6, oid), ...(critical ? [der(1, 'ff')] : []), der(4, value));
const time = (d: Date) => {
  const digits = d.toISOString().replace(/[-:T]|\.\d+/g, '');
  return d.getUTCFullYear() < 2050 ? der(0x17, Buffer.from(digits.slice(2))) : der(0x18, Buffer.from(digits));
};
const commonName = (name: string) => sequence(der(0x31, sequence(der(6, '550403'), der(0x0c, Buffer.from(name)))));

export function certificate(o: CertificateOptions): Hex {
  const { names = [], ca = false, usage = ca ? 0x06 : 0x80, purposes = [SERVER], extra = [], algorithm: hash = 'sha256' } = o;
  const day = 86_400_000;
  const { from = new Date(Date.now() - day), to = new Date(Date.now() + 90 * day) } = o;
  const algorithm = sequence(der(6, hash === 'sha256' ? '2a864886f70d01010b' : '2a864886f70d01010c'), der(5));
  const body = sequence(
    der(0xa0, der(2, '02')), der(2, '01'), algorithm, commonName('Test issuer'), sequence(time(from), time(to)), commonName(names[0] ?? 'Test'),
    o.key.publicKey.export({ type: 'spki', format: 'der' }),
    der(0xa3, sequence(
      extension('551d13', sequence(...(ca ? [der(1, 'ff')] : []), ...(o.pathLength === undefined ? [] : [der(2, Buffer.from([o.pathLength]))])), true),
      extension('551d0f', der(3, Buffer.from([0, usage])), true),
      ...(purposes ? [extension('551d25', sequence(...purposes.map((p) => der(6, p))))] : []),
      ...(names.length ? [extension('551d11', sequence(...names.map((n) => der(0x82, Buffer.from(n)))))] : []),
      ...extra.map(([oid, critical]) => extension(oid, der(5), critical)),
    )),
  );
  return toHex(sequence(body, algorithm, der(3, '00', sign(hash, body, o.issuer.privateKey))));
}

export function modulus({ publicKey }: KeyPair): Hex {
  return toHex(Buffer.from(publicKey.export({ format: 'jwk' }).n!, 'base64url'));
}

const HALF_ORDER = 0x7fffffff800000007fffffffffffffffde737d56d38bcf4279dce5617e3192a8n;
const ORDER = 0xffffffff00000000ffffffffffffffffbce6faada7179e84f3b9cac2fc632551n;

/** Like `openssl dgst -sha256 -sign`; for P-256 already in the form the contract expects */
export function signText(text: string, { privateKey }: KeyPair): Hex {
  if (privateKey.asymmetricKeyType === 'rsa') return toHex(sign('sha256', Buffer.from(text), privateKey));
  const raw = sign('sha256', Buffer.from(text), { key: privateKey, dsaEncoding: 'ieee-p1363' });
  const s = BigInt(toHex(raw.subarray(32)));
  return concatHex([toHex(raw.subarray(0, 32)), toHex(s > HALF_ORDER ? ORDER - s : s, { size: 32 })]);
}

export const fromPem = (pem: string): Hex[] =>
  [...pem.matchAll(/-----BEGIN CERTIFICATE-----([^-]+)-----END CERTIFICATE-----/g)].map((m) => toHex(Buffer.from(m[1]!, 'base64')));

export const sha256Hex = (data: Buffer) => createHash('sha256').update(data).digest('hex');
