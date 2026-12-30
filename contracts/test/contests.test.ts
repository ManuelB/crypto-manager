import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { network } from 'hardhat';
import { getAddress, parseUnits } from 'viem';

const { viem, networkHelpers } = await network.create();
const eur = (n: number) => parseUnits(String(n), 6);
const DAY = 86_400n;

async function setup() {
  const [organizer, anna, ben, stranger] = await viem.getWalletClients();
  const euro = await viem.deployContract('TestEuro');
  const contests = await viem.deployContract('Contests');
  await euro.write.mint([organizer.account.address, eur(500)]);
  await euro.write.approve([contests.address, eur(500)]);
  const start = BigInt(await networkHelpers.time.latest());
  const end = start + 30n * DAY;
  const create = (prizes = [eur(100), eur(10)]) => contests.write.create([euro.address, start, end, prizes, 'Rules']);
  const balance = (who: typeof anna) => euro.read.balanceOf([who.account.address]);
  return { organizer, anna, ben, stranger, euro, contests, start, end, create, balance };
}

describe('Contests', () => {
  it('takes the prize money at creation', async () => {
    const { contests, euro, create, organizer, end } = await networkHelpers.loadFixture(setup);
    await create();
    assert.equal(await euro.read.balanceOf([contests.address]), eur(110));
    assert.deepEqual(await contests.read.byOrganizer([organizer.account.address]), [1n]);
    const c = await contests.read.get([1n]);
    assert.equal(c.organizer, getAddress(organizer.account.address));
    assert.equal(c.end, end);
    assert.equal(c.status, 1);
    assert.deepEqual(c.prizes, [eur(100), eur(10)]);
    assert.equal(c.rules, 'Rules');
  });

  it('pays the winners after the end, exactly once', async () => {
    const { contests, create, anna, ben, end, balance } = await networkHelpers.loadFixture(setup);
    await create();
    const settle = () => contests.write.settle([1n, [anna.account.address, ben.account.address], 'bafk']);
    await viem.assertions.revertWithCustomError(settle(), contests, 'TooEarly');
    await networkHelpers.time.increaseTo(end);
    await settle();
    assert.equal(await balance(anna), eur(100));
    assert.equal(await balance(ben), eur(10));
    const c = await contests.read.get([1n]);
    assert.equal(c.status, 2);
    assert.equal(c.evidence, 'bafk');
    await viem.assertions.revertWithCustomError(settle(), contests, 'NotOpen');
    await viem.assertions.revertWithCustomError(contests.write.refund([1n]), contests, 'NotOpen');
  });

  it('returns prizes nobody won', async () => {
    const { contests, create, organizer, anna, end, balance } = await networkHelpers.loadFixture(setup);
    await create();
    await networkHelpers.time.increaseTo(end);
    await contests.write.settle([1n, [anna.account.address], '']);
    assert.equal(await balance(anna), eur(100));
    assert.equal(await balance(organizer), eur(400));
  });

  it('lets only the organizer settle and refund', async () => {
    const { contests, create, stranger, end } = await networkHelpers.loadFixture(setup);
    await create();
    await networkHelpers.time.increaseTo(end + 31n * DAY);
    const as = { account: stranger.account };
    await viem.assertions.revertWithCustomError(contests.write.settle([1n, [stranger.account.address], ''], as), contests, 'NotOrganizer');
    await viem.assertions.revertWithCustomError(contests.write.refund([1n], as), contests, 'NotOrganizer');
  });

  it('locks the prize money until 30 days after the end', async () => {
    const { contests, create, organizer, end, balance } = await networkHelpers.loadFixture(setup);
    await create();
    await networkHelpers.time.increaseTo(end + 29n * DAY);
    await viem.assertions.revertWithCustomError(contests.write.refund([1n]), contests, 'TooEarly');
    await networkHelpers.time.increaseTo(end + 30n * DAY);
    await contests.write.refund([1n]);
    assert.equal(await balance(organizer), eur(500));
  });

  it('keeps the prize money of different contests apart', async () => {
    const { contests, euro, create, anna, end } = await networkHelpers.loadFixture(setup);
    await create([eur(100)]);
    await create([eur(10)]);
    await networkHelpers.time.increaseTo(end);
    await contests.write.settle([1n, [anna.account.address], '']);
    assert.equal(await euro.read.balanceOf([contests.address]), eur(10));
  });

  it('rejects invalid input', async () => {
    const { contests, euro, start, end, create, anna } = await networkHelpers.loadFixture(setup);
    const make = (s: bigint, e: bigint, p: bigint[]) => contests.write.create([euro.address, s, e, p, '']);
    await viem.assertions.revertWithCustomError(make(end, start, [1n]), contests, 'InvalidPeriod');
    await viem.assertions.revertWithCustomError(make(start - 10n, start - 5n, [1n]), contests, 'InvalidPeriod');
    await viem.assertions.revertWithCustomError(make(start, end, []), contests, 'InvalidPrizes');
    await viem.assertions.revertWithCustomError(make(start, end, [1n, 0n]), contests, 'InvalidPrizes');
    await create([eur(10)]);
    await networkHelpers.time.increaseTo(end);
    const who = anna.account.address;
    await viem.assertions.revertWithCustomError(contests.write.settle([1n, [], '']), contests, 'InvalidWinners');
    await viem.assertions.revertWithCustomError(contests.write.settle([1n, [who, who], '']), contests, 'InvalidWinners');
    await viem.assertions.revertWithCustomError(contests.write.settle([9n, [who], '']), contests, 'NotOpen');
  });
});
