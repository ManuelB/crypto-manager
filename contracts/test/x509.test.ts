import assert from 'node:assert/strict';
import { X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { network } from 'hardhat';
import { hexToBytes, type Hex } from 'viem';
import { ROOTS } from '../../src/app/chain/roots.ts';
import { certificate, ecKey, fromPem, modulus, PURPOSES, rsaKey, type CertificateOptions } from '../support/certificates.ts';

const root = rsaKey();
const middle = rsaKey();
const site = rsaKey();
const middleCertificate = certificate({ key: middle, issuer: root, ca: true, pathLength: 0 });
const leaf = (options: Partial<CertificateOptions> = {}) => certificate({ key: site, issuer: middle, names: ['www.example.org', 'example.org'], ...options });

describe('X509 with real certificates', async () => {
  // The recorded certificates expire, so the clock of this chain is set to the day they were recorded.
  const { viem } = await network.create({ override: { initialDate: '2026-12-30T12:00:00Z' } });
  const checker = await viem.deployContract('X509Harness', [[...ROOTS]]);
  const load = async (name: string) => fromPem(await readFile(new URL(`certificates/${name}.pem`, import.meta.url), 'utf8'));

  it("accepts a chain by Let's Encrypt and returns the key of the website", async () => {
    const chain = await load('lets-encrypt');
    assert.equal(chain.length, 3);
    const key = await checker.read.verify([chain, 'wikimedia.de']);
    const expected = new X509Certificate(hexToBytes(chain[0]!)).publicKey.export({ format: 'jwk' });
    assert.equal(key.modulus, `0x${Buffer.from(expected.n!, 'base64url').toString('hex')}`);
    // Root YR is trusted directly as well, so the cross-signed certificate at the end may be missing.
    await checker.read.verify([chain.slice(0, 2), 'wikimedia.de']);
  });

  it('accepts a chain by DigiCert, but only for the names listed', async () => {
    const chain = await load('digicert');
    await checker.read.verify([chain, 'caritas.de']);
    for (const name of ['www.caritas.de', '*.example.org', 'aritas.de', 'wikimedia.de']) {
      await viem.assertions.revertWithCustomError(checker.read.verify([chain, name]), checker, 'WrongDomain');
    }
  });

  it('rejects chains with SHA-384 cleanly', async () => {
    await viem.assertions.revertWithCustomError(checker.read.verify([await load('sectigo-sha384'), 'unicef.de']), checker, 'UnsupportedAlgorithm');
  });

  it('reads the same dates as OpenSSL', async () => {
    for (const der of [...await load('lets-encrypt'), ...await load('digicert')]) {
      const { validFrom, validTo } = new X509Certificate(hexToBytes(der));
      assert.deepEqual(await checker.read.dates([der]), [validFrom, validTo].map((d) => BigInt(Date.parse(d) / 1000)));
    }
  });
});

describe('X509 with forged certificates', async () => {
  const { viem } = await network.create();
  const checker = await viem.deployContract('X509Harness', [[modulus(rsaKey()), modulus(root)]]);
  const verify = (chain: Hex[], domain = 'example.org') => checker.read.verify([chain, domain]);
  const rejects = (chain: Hex[], error: string, domain?: string) => viem.assertions.revertWithCustomError(verify(chain, domain), checker, error);
  const day = 86_400_000;

  it('builds test certificates that OpenSSL accepts', async () => {
    const [a, b] = [leaf(), middleCertificate].map((c) => new X509Certificate(hexToBytes(c)));
    assert(a!.verify(b!.publicKey) && b!.verify(root.publicKey) && b!.ca && !a!.ca);
    assert.equal(a!.checkHost('example.org'), 'example.org');
  });

  it('accepts a correct chain, with RSA and P-256 keys', async () => {
    assert.equal((await verify([leaf(), middleCertificate])).modulus, modulus(site));
    const key = ecKey();
    const { x } = key.publicKey.export({ format: 'jwk' });
    assert.equal((await verify([leaf({ key }), middleCertificate])).x, `0x${Buffer.from(x!, 'base64url').toString('hex')}`);
  });

  it('rejects issuers that may not issue certificates', async () => {
    // The classic attack: the owner of evil.org uses their real certificate to issue one for example.org.
    const evil = rsaKey();
    const evilCertificate = certificate({ key: evil, issuer: middle, names: ['evil.org'] });
    await rejects([leaf({ issuer: evil }), evilCertificate, middleCertificate], 'NotAnIssuer');
    const as = (options: Partial<CertificateOptions>) => [leaf({ issuer: evil }), certificate({ key: evil, issuer: root, ca: true, ...options })];
    await verify(as({}));
    await rejects(as({ ca: false, usage: 0x06 }), 'NotAnIssuer');
    await rejects(as({ usage: 0x82 }), 'NotAnIssuer');
    await rejects(as({ purposes: [PURPOSES.EMAIL] }), 'NotForServers');
  });

  it('respects the maximum length below an issuer', async () => {
    const extra = rsaKey();
    const chain = (pathLength: number) => [
      leaf({ issuer: extra }), certificate({ key: extra, issuer: middle, ca: true }), certificate({ key: middle, issuer: root, ca: true, pathLength }),
    ];
    await verify(chain(1));
    await rejects(chain(0), 'NotAnIssuer');
  });

  it('rejects broken signatures and unknown roots', async () => {
    await rejects([leaf({ issuer: rsaKey() }), middleCertificate], 'BrokenChain');
    await rejects([leaf()], 'UntrustedIssuer');
    await rejects([leaf(), certificate({ key: middle, issuer: rsaKey(), ca: true })], 'UntrustedIssuer');
    // One changed letter in the domain
    const forged = leaf().replace(Buffer.from('www.example.org').toString('hex'), Buffer.from('www.exbmple.org').toString('hex')) as Hex;
    await rejects([forged, middleCertificate], 'BrokenChain');
    await rejects([], 'InvalidChainLength');
    await rejects(Array.from({ length: 6 }, () => leaf()), 'InvalidChainLength');
  });

  it('checks the dates of every certificate', async () => {
    const past = { from: new Date(Date.now() - 9 * day), to: new Date(Date.now() - day) };
    const future = { from: new Date(Date.now() + 5 * day) };
    for (const dates of [past, future]) {
      await rejects([leaf(dates), middleCertificate], 'NotValidNow');
      await rejects([leaf(), certificate({ key: middle, issuer: root, ca: true, ...dates })], 'NotValidNow');
    }
  });

  it('checks purpose, names and critical extensions', async () => {
    await rejects([leaf({ purposes: [PURPOSES.EMAIL] }), middleCertificate], 'NotForServers');
    await verify([leaf({ purposes: [PURPOSES.EMAIL, PURPOSES.SERVER] }), middleCertificate]);
    await rejects([leaf({ names: ['*.example.org', 'example.org.evil.com', 'xexample.org'] }), middleCertificate], 'WrongDomain');
    await rejects([leaf({ names: [] }), middleCertificate], 'WrongDomain');
    await rejects([leaf({ extra: [['551d1e', true]] }), middleCertificate], 'UnsupportedExtension');
    await verify([leaf({ extra: [['551d1e', false]] }), middleCertificate]);
  });

  it('rejects unsupported keys and algorithms', async () => {
    await rejects([leaf({ key: ecKey('P-384') }), middleCertificate], 'UnsupportedAlgorithm');
    await rejects([leaf({ algorithm: 'sha384' }), middleCertificate], 'UnsupportedAlgorithm');
  });

  it('rejects damaged data instead of misreading it', async () => {
    const good = leaf();
    await rejects([`${good}00`, middleCertificate], 'Malformed');
    await rejects([good.slice(0, -2) as Hex, middleCertificate], 'Malformed');
    await rejects(['0x', middleCertificate], 'Malformed');
    await rejects(['0x3080', middleCertificate], 'Malformed');
  });

  it('reads dates correctly around leap days and after 2050', async () => {
    for (const text of ['2028-02-29T23:59:59Z', '2027-03-01T00:00:00Z', '2027-12-31T12:34:56Z', '2049-12-31T23:59:59Z', '2050-01-01T00:00:00Z', '2100-03-01T00:00:00Z', '2000-02-29T00:00:00Z']) {
      const date = new Date(text);
      assert.deepEqual(await checker.read.dates([leaf({ from: date, to: date })]), [BigInt(+date / 1000), BigInt(+date / 1000)]);
    }
  });
});
