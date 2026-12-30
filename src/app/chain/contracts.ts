import { erc20Abi, padHex, stringToHex, type Address, type Call } from 'viem';
import type { Settings } from '../data/settings';
import { CONTRACTS, isDeployed } from './deployments';
import { affiliatePayoutsAbi, contestsAbi } from './generated';
import { networkOf, publicClient, toEuro, toUnits } from './networks';

const CONTESTS = CONTRACTS.contests.address;
const AFFILIATE_PAYOUTS = CONTRACTS.affiliatePayouts.address;

const approve = (settings: Settings, spender: Address, amount: bigint): Call =>
  ({ to: networkOf(settings).euro, abi: erc20Abi, functionName: 'approve', args: [spender, amount] }) as Call;

// ---------- Contests ----------

/** Public and unchangeable on the chain. */
export interface ContestRules {
  v: 1;
  /** score: most points. traffic: most referred visitors. */
  kind: 'score' | 'traffic';
  title: string;
  /** Month, e.g. "2027-01" */
  period: string;
  /** Missing for "traffic" if all games count */
  app?: string;
  board?: string;
}

export interface Contest {
  id: bigint;
  rules: ContestRules;
  start: number;
  end: number;
  status: 'open' | 'settled' | 'refunded';
  /** In euros, by place */
  prizes: number[];
  winners: readonly Address[];
  evidence: string;
}

const STATUS = [null, 'open', 'settled', 'refunded'] as const;

export async function listContests(settings: Settings, organizer: Address): Promise<Contest[]> {
  const contract = { address: CONTESTS, abi: contestsAbi } as const;
  const client = publicClient(settings);
  if (!(await isDeployed(settings, 'contests'))) return [];
  const ids = await client.readContract({ ...contract, functionName: 'byOrganizer', args: [organizer] });
  const contests = await Promise.all(ids.map(async (id): Promise<Contest | null> => {
    const c = await client.readContract({ ...contract, functionName: 'get', args: [id] });
    const rules = parseRules(c.rules);
    const status = STATUS[c.status];
    if (!rules || !status) return null;
    return { id, rules, status, start: Number(c.start), end: Number(c.end), prizes: c.prizes.map(toEuro), winners: c.winners, evidence: c.evidence };
  }));
  return contests.filter((c) => c !== null).sort((a, b) => b.end - a.end || Number(b.id - a.id));
}

function parseRules(text: string): ContestRules | null {
  try {
    const rules = JSON.parse(text);
    return rules?.v === 1 && (rules.kind === 'score' || rules.kind === 'traffic') && typeof rules.period === 'string' ? rules : null;
  } catch {
    return null;
  }
}

export function createContestCalls(settings: Settings, rules: ContestRules, start: number, end: number, prizes: number[]): Call[] {
  const units = prizes.map(toUnits);
  const pool = units.reduce((a, b) => a + b, 0n);
  return [
    approve(settings, CONTESTS, pool),
    {
      to: CONTESTS, abi: contestsAbi, functionName: 'create',
      args: [networkOf(settings).euro, BigInt(start), BigInt(end), units, JSON.stringify(rules)],
    } as Call,
  ];
}

export const settleContestCall = (id: bigint, winners: Address[], evidence: string): Call =>
  ({ to: CONTESTS, abi: contestsAbi, functionName: 'settle', args: [id, winners, evidence] }) as Call;

export const refundContestCall = (id: bigint): Call => ({ to: CONTESTS, abi: contestsAbi, functionName: 'refund', args: [id] }) as Call;

export const REFUND_DELAY_S = 30 * 86_400;

// ---------- Affiliates ----------

const periodKey = (period: string) => padHex(stringToHex(period), { size: 32, dir: 'right' });

export interface Payment {
  affiliate: Address;
  /** In euros */
  amount: number;
}

export function payAffiliatesCalls(settings: Settings, period: string, payments: Payment[], evidence: string): Call[] {
  const amounts = payments.map((p) => toUnits(p.amount));
  return [
    approve(settings, AFFILIATE_PAYOUTS, amounts.reduce((a, b) => a + b, 0n)),
    {
      to: AFFILIATE_PAYOUTS, abi: affiliatePayoutsAbi, functionName: 'pay',
      args: [networkOf(settings).euro, periodKey(period), payments.map((p) => p.affiliate), amounts, evidence],
    } as Call,
  ];
}

/** Amounts already paid in euros, in the order of the request */
export async function paidAmounts(settings: Settings, payer: Address, period: string, affiliates: Address[]): Promise<number[]> {
  const client = publicClient(settings);
  if (affiliates.length === 0 || !(await isDeployed(settings, 'affiliatePayouts'))) return affiliates.map(() => 0);
  const paid = await client.readContract({
    address: AFFILIATE_PAYOUTS, abi: affiliatePayoutsAbi, functionName: 'paid',
    args: [payer, networkOf(settings).euro, periodKey(period), affiliates],
  });
  return paid.map(toEuro);
}
