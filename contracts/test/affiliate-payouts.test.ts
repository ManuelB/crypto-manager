import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { network } from 'hardhat';
import { parseUnits, stringToHex, zeroAddress } from 'viem';

const { viem, networkHelpers } = await network.create();
const eur = (n: number) => parseUnits(String(n), 6);
const period = (s: string) => stringToHex(s, { size: 32 });

async function setup() {
  const [payer, anna, ben] = await viem.getWalletClients();
  const euro = await viem.deployContract('TestEuro');
  const payouts = await viem.deployContract('AffiliatePayouts');
  await euro.write.mint([payer.account.address, eur(100)]);
  await euro.write.approve([payouts.address, eur(100)]);
  const pay = (p: string, who: `0x${string}`[], amounts: bigint[]) => payouts.write.pay([euro.address, period(p), who, amounts, 'bafk']);
  return { payer, euro, payouts, pay, a: anna.account.address, b: ben.account.address };
}

describe('AffiliatePayouts', () => {
  it('pays several affiliates at once and remembers the amounts', async () => {
    const { payer, euro, payouts, pay, a, b } = await networkHelpers.loadFixture(setup);
    await pay('2027-01', [a, b], [eur(12), eur(3)]);
    assert.equal(await euro.read.balanceOf([a]), eur(12));
    assert.equal(await euro.read.balanceOf([b]), eur(3));
    assert.equal(await euro.read.balanceOf([payouts.address]), 0n);
    const paid = (p: string) => payouts.read.paid([payer.account.address, euro.address, period(p), [a, b]]);
    assert.deepEqual(await paid('2027-01'), [eur(12), eur(3)]);
    assert.deepEqual(await paid('2027-02'), [0n, 0n]);
  });

  it('never pays a period twice, not even within one batch', async () => {
    const { euro, payouts, pay, a, b } = await networkHelpers.loadFixture(setup);
    await pay('2027-01', [a], [eur(5)]);
    await viem.assertions.revertWithCustomError(pay('2027-01', [b, a], [eur(5), eur(5)]), payouts, 'AlreadyPaid');
    await viem.assertions.revertWithCustomError(pay('2027-02', [b, b], [eur(5), eur(5)]), payouts, 'AlreadyPaid');
    assert.equal(await euro.read.balanceOf([b]), 0n);
    await pay('2027-02', [a], [eur(5)]);
    assert.equal(await euro.read.balanceOf([a]), eur(10));
  });

  it('rejects invalid batches', async () => {
    const { payouts, pay, a } = await networkHelpers.loadFixture(setup);
    for (const [who, amounts] of [[[], []], [[a], []], [[a], [0n]], [[zeroAddress], [1n]]] as [`0x${string}`[], bigint[]][]) {
      await viem.assertions.revertWithCustomError(pay('x', who, amounts), payouts, 'InvalidBatch');
    }
  });
});
