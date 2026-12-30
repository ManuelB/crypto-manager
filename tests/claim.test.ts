import { execFileSync } from 'node:child_process';
import { createHash, createPublicKey, verify } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { hexToBytes } from 'viem';
import { describe, expect, it } from 'vitest';
import { certificate, ecKey, rsaKey } from '../contracts/support/certificates';
import { claimCommand, parseClaimFile, parseClaimOutput } from '../src/app/chain/claim';
import { parseDomain } from '../src/app/chain/donations';
import { ROOTS } from '../src/app/chain/roots';

const TEXT = 'I claim the donations for example.org.\nCampaign: 1\nPay to: 0x52908400098527886E0F7030069857D2E4169EE7';
const HALF_ORDER = 0x7fffffff800000007fffffffffffffffde737d56d38bcf4279dce5617e3192a8n;

function runCommand(key: ReturnType<typeof rsaKey>): string {
  const folder = mkdtempSync(join(tmpdir(), 'claim-'));
  const der = certificate({ key, issuer: rsaKey(), names: ['example.org'] });
  writeFileSync(join(folder, 'privkey.pem'), key.privateKey.export({ type: 'pkcs8', format: 'pem' }));
  writeFileSync(join(folder, 'fullchain.pem'), `-----BEGIN CERTIFICATE-----\n${Buffer.from(hexToBytes(der)).toString('base64')}\n-----END CERTIFICATE-----\n`);
  return execFileSync('bash', ['-c', claimCommand(TEXT, 'example.org').replaceAll('/etc/letsencrypt/live/example.org', folder)], { encoding: 'utf8' });
}

describe('Claiming donations', () => {
  it('reads the output of OpenSSL with an RSA key', () => {
    const key = rsaKey();
    const { chain, signature } = parseClaimOutput(runCommand(key));
    expect(chain).toHaveLength(1);
    expect(verify('sha256', Buffer.from(TEXT), key.publicKey, hexToBytes(signature))).toBe(true);
  });

  it('brings P-256 signatures into the form the contract expects', () => {
    const key = ecKey();
    for (let i = 0; i < 12; i++) { // half of all signatures have a high s, some have short numbers
      const { signature } = parseClaimOutput(runCommand(key));
      expect(signature).toHaveLength(2 + 128);
      expect(BigInt(`0x${signature.slice(66)}`) <= HALF_ORDER).toBe(true);
      expect(verify('sha256', Buffer.from(TEXT), { key: key.publicKey, dsaEncoding: 'ieee-p1363' }, hexToBytes(signature))).toBe(true);
    }
  });

  it('explains what is missing and refuses private keys', () => {
    expect(() => parseClaimOutput('-----BEGIN RSA PRIVATE KEY-----')).toThrow(/private key/);
    expect(() => parseClaimOutput('abcd')).toThrow(/No certificate/);
    expect(() => parseClaimOutput('-----BEGIN CERTIFICATE-----\nAAAA\n-----END CERTIFICATE-----')).toThrow(/No signature/);
    expect(() => parseClaimFile('{}')).toThrow(/not a claim file/);
    expect(() => parseClaimFile('hello')).toThrow(/not a claim file/);
  });

  it('never puts foreign text into a shell command', () => {
    expect(() => claimCommand("x'; rm -rf / #", 'example.org')).toThrow(/unexpected/);
    expect(() => claimCommand(TEXT, 'example.org; ls')).toThrow(/unexpected/);
  });

  it('turns what people type into a domain', () => {
    expect(['https://Example.org/about', ' example.org ', 'müller.de', 'a.b-c.co.uk'].map(parseDomain)).toEqual(['example.org', 'example.org', 'xn--mller-kva.de', 'a.b-c.co.uk']);
    expect(['', 'example', '127.0.0.1', '*.example.org', 'a b.org', 'user@'].map(parseDomain)).toEqual([null, null, null, null, null, null]);
  });
});

describe('Trusted certificate authorities', () => {
  it('match the published fingerprints of their public keys', () => {
    const fingerprints = ROOTS.map((modulus) => {
      const key = createPublicKey({ key: { kty: 'RSA', e: 'AQAB', n: Buffer.from(hexToBytes(modulus)).toString('base64url') }, format: 'jwk' });
      return createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex');
    });
    // Computed with OpenSSL: X1 and DigiCert G2 from the certificates of the operating system, YR from letsencrypt.org
    expect(fingerprints).toEqual([
      '0b9fa5a59eed715c26c1020c711b4f6ec42d58b0015e14337a39dad301c5afc3',
      '7e4e8838a8add6295de7ae3b047d3aba3488ab95db0a0aa56d897a00d8618bcf',
      '8bb593a93be1d0e8a822bb887c547890c3e706aad2dab76254f97fb36b82fc26',
    ]);
  });
});
