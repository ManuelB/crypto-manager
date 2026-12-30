import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { network } from 'hardhat';
import { getAddress, parseUnits, zeroAddress, type Hex } from 'viem';
import { certificate, ecKey, modulus, rsaKey, signText, type KeyPair } from '../support/certificates.ts';

const { viem, networkHelpers } = await network.create();
const eur = (n: number) => parseUnits(String(n), 6);
const DAY = 86_400;
const root = rsaKey();
const middle = rsaKey();
const middleCertificate = certificate({ key: middle, issuer: root, ca: true, pathLength: 0, to: new Date(Date.now() + 999 * DAY * 1000) });
const chainFor = (key: KeyPair, name = 'example.org'): Hex[] => [certificate({ key, issuer: middle, names: [name], to: new Date(Date.now() + 200 * DAY * 1000) }), middleCertificate];
const site = rsaKey();

async function setup() {
  const [organizer, donor, charity, me, stranger] = (await viem.getWalletClients()).map((w) => ({ wallet: w, address: getAddress(w.account.address) }));
  const euro = await viem.deployContract('TestEuro');
  const donations = await viem.deployContract('Donations', [[modulus(root)]]);
  await euro.write.mint([donor!.address, eur(1000)]);
  const end = (await networkHelpers.time.latest()) + 30 * DAY;
  await donations.write.create(['example.org', 'New roof', me!.address, BigInt(end)]);
  const { box } = await donations.read.get([1n]);
  const donate = (amount: number, to = box) => euro.write.transfer([to, eur(amount)], { account: donor!.wallet.account });
  const claim = async ({ id = 1n, recipient = charity!.address, key = site, chain = chainFor(key), signature }: { id?: bigint; recipient?: Hex; key?: KeyPair; chain?: Hex[]; signature?: Hex } = {}) =>
    donations.write.claim([id, euro.address, recipient, chain, signature ?? signText(await donations.read.claimText([id, recipient]), key)], { account: stranger!.wallet.account });
  const balance = (who: { address: Hex }) => euro.read.balanceOf([who.address]);
  const rejects = (call: Promise<unknown>, error: string) => viem.assertions.revertWithCustomError(call, donations, error);
  return { organizer: organizer!, donor: donor!, charity: charity!, me: me!, stranger: stranger!, euro, donations, box, end, donate, claim, balance, rejects };
}

describe('Donations', () => {
  it('pays the organization, as often as new donations arrive', async () => {
    const { donate, claim, balance, charity, donations, euro, end } = await networkHelpers.loadFixture(setup);
    await donate(100);
    await claim();
    assert.equal(await balance(charity), eur(100));
    await donate(20);
    // Months later the website has a new key, as is usual with Let's Encrypt.
    await networkHelpers.time.increaseTo(end + 89 * DAY);
    await claim({ key: rsaKey() });
    assert.equal(await balance(charity), eur(120));
    assert.equal(await donations.read.claimed([1n, euro.address]), eur(120));
  });

  it('accepts signatures with P-256 keys', async () => {
    const { donate, claim, balance, charity } = await networkHelpers.loadFixture(setup);
    await donate(5);
    await claim({ key: ecKey() });
    assert.equal(await balance(charity), eur(5));
  });

  it('gives unclaimed money to the fallback address, but not before 90 days are over', async () => {
    const { donate, claim, balance, me, charity, end, donations, euro, rejects } = await networkHelpers.loadFixture(setup);
    await donate(70);
    const release = () => donations.write.release([1n, euro.address]);
    await rejects(release(), 'ClaimPeriodRunning');
    await networkHelpers.time.increaseTo(end + 90 * DAY - 5);
    await rejects(release(), 'ClaimPeriodRunning');
    await networkHelpers.time.increaseTo(end + 90 * DAY);
    await rejects(claim(), 'ClaimPeriodOver');
    await release();
    assert.deepEqual([await balance(me), await balance(charity)], [eur(70), 0n]);
    assert.equal(await donations.read.released([1n, euro.address]), eur(70));
    await rejects(release(), 'NothingToPay');
    await donate(3); // late donations are not stuck
    await release();
    assert.equal(await balance(me), eur(73));
  });

  it('rejects signatures by other keys and for other recipients', async () => {
    const { donate, claim, stranger, charity, donations, rejects } = await networkHelpers.loadFixture(setup);
    await donate(10);
    const text = await donations.read.claimText([1n, charity.address]);
    // Someone sees the claim in the mempool and wants to redirect it to themselves.
    await rejects(claim({ recipient: stranger.address, signature: signText(text, site) }), 'WrongSignature');
    await rejects(claim({ key: rsaKey(), chain: chainFor(site) }), 'WrongSignature');
    await rejects(claim({ key: ecKey(), chain: chainFor(ecKey()) }), 'WrongSignature');
    await rejects(claim({ signature: '0x' }), 'WrongSignature');
    await rejects(claim({ chain: chainFor(site, 'evil.org') }), 'WrongDomain');
    await rejects(claim({ recipient: zeroAddress }), 'InvalidRecipient');
  });

  it('keeps campaigns apart, and a signature is only valid for one', async () => {
    const { donate, claim, me, balance, charity, donations, end, box, rejects } = await networkHelpers.loadFixture(setup);
    await donations.write.create(['example.org', 'Second', me.address, BigInt(end)]);
    const second = (await donations.read.get([2n])).box;
    await donate(10);
    await donate(7, second);
    await rejects(claim({ id: 2n, signature: signText(await donations.read.claimText([1n, charity.address]), site) }), 'WrongSignature');
    await claim({ id: 2n });
    assert.equal(await balance(charity), eur(7));
    assert.equal(await balance({ address: box }), eur(10));
  });

  it('lets nobody empty a box directly', async () => {
    const { donate, box, euro, organizer } = await networkHelpers.loadFixture(setup);
    await donate(10);
    const contract = await viem.getContractAt('DonationBox', box);
    await viem.assertions.revertWithCustomError(contract.write.empty([euro.address, organizer.address]), contract, 'NotAllowed');
  });

  it('writes a text that can be read and copied', async () => {
    const { donations, charity } = await networkHelpers.loadFixture(setup);
    assert.equal(await donations.read.claimText([1n, charity.address]),
      `I claim the donations for example.org.\nCampaign: 1\nPay to: ${charity.address}\nContract: ${getAddress(donations.address)}\nChain ID: 31337`);
  });

  it('rejects invalid campaigns', async () => {
    const { donations, me, end, rejects } = await networkHelpers.loadFixture(setup);
    const create = (domain: string, to: Hex = me.address, until = end) => donations.write.create([domain, '', to, BigInt(until)]);
    for (const domain of ['', 'org', 'Example.org', 'exa mple.org', '*.example.org', '.example.org', 'example.org.', 'a..org', '-a.org', 'a-.org', 'a.org-', 'https://example.org', "a'b.org", 'müller.de']) {
      await rejects(create(domain), 'InvalidDomain');
    }
    await create('xn--mller-kva.de');
    await rejects(create('example.org', zeroAddress), 'InvalidRecipient');
    await rejects(create('example.org', me.address, end - 60 * DAY), 'InvalidEnd');
    await rejects(create('example.org', me.address, end + 400 * DAY), 'InvalidEnd');
    await rejects(donations.read.get([99n]), 'UnknownCampaign');
  });
});
