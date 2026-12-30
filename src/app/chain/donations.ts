import { erc20Abi, type Address, type Call } from 'viem';
import type { Access } from '../data/settings';
import type { Claim } from './claim';
import { CONTRACTS } from './deployments';
import { donationsAbi } from './generated';
import { networkOf, publicClient, toEuro } from './networks';

const contract = { address: CONTRACTS.donations.address, abi: donationsAbi } as const;

export const CLAIM_DAYS = 90;
const CLAIM_PERIOD_S = CLAIM_DAYS * 86_400;
/** The contract allows 366 days. */
export const MAX_DURATION_DAYS = 365;

export interface Campaign {
  id: bigint;
  domain: string;
  title: string;
  organizer: Address;
  fallbackRecipient: Address;
  /** End of the collection, Unix seconds */
  end: number;
  /** Until then the organization can claim, after that the money goes to the fallback address. */
  claimUntil: number;
  /** Donors send EURC to this address. */
  box: Address;
  /** In euros: waiting in the box, claimed by the organization, paid to the fallback address */
  balance: number;
  claimed: number;
  released: number;
}

export async function loadCampaign(access: Access, id: bigint): Promise<Campaign> {
  const client = publicClient(access);
  const { euro } = networkOf(access);
  const [c, claimed, released] = await Promise.all([
    client.readContract({ ...contract, functionName: 'get', args: [id] }),
    client.readContract({ ...contract, functionName: 'claimed', args: [id, euro] }),
    client.readContract({ ...contract, functionName: 'released', args: [id, euro] }),
  ]);
  const balance = await client.readContract({ address: euro, abi: erc20Abi, functionName: 'balanceOf', args: [c.box] });
  const end = Number(c.end);
  return {
    id, end, claimUntil: end + CLAIM_PERIOD_S, domain: c.domain, title: c.title, organizer: c.organizer, fallbackRecipient: c.fallbackRecipient,
    box: c.box, balance: toEuro(balance), claimed: toEuro(claimed), released: toEuro(released),
  };
}

export async function listCampaigns(access: Access, organizer: Address): Promise<Campaign[]> {
  const client = publicClient(access);
  if (!(await client.getCode({ address: contract.address }))) return [];
  const ids = await client.readContract({ ...contract, functionName: 'byOrganizer', args: [organizer] });
  return Promise.all([...ids].reverse().map((id) => loadCampaign(access, id)));
}

export const claimText = (access: Access, id: bigint, recipient: Address): Promise<string> =>
  publicClient(access).readContract({ ...contract, functionName: 'claimText', args: [id, recipient] });

export const claimRequest = (access: Access, id: bigint, { recipient, chain, signature }: Claim) =>
  ({ ...contract, functionName: 'claim', args: [id, networkOf(access).euro, recipient, chain, signature] }) as const;

/** Lets the contract check a claim without sending anything. Returns the amount in euros, or fails with the reason. */
export async function checkClaim(access: Access, id: bigint, claim: Claim): Promise<number> {
  const { result } = await publicClient(access).simulateContract(claimRequest(access, id, claim));
  return toEuro(result);
}

export const claimCall = (access: Access, id: bigint, claim: Claim): Call => {
  const { address: to, ...call } = claimRequest(access, id, claim);
  return { to, ...call } as Call;
};

export const createCampaignCall = (domain: string, title: string, fallbackRecipient: Address, end: number): Call =>
  ({ to: contract.address, abi: donationsAbi, functionName: 'create', args: [domain, title, fallbackRecipient, BigInt(end)] }) as Call;

export const releaseCall = (access: Access, id: bigint): Call =>
  ({ to: contract.address, abi: donationsAbi, functionName: 'release', args: [id, networkOf(access).euro] }) as Call;

/** "https://Example.org/about" becomes "example.org", international names take their "xn--" form. */
export function parseDomain(input: string): string | null {
  const text = input.trim().replace(/^[a-z]+:\/\//i, '');
  const url = `https://${text}`;
  if (!text || !URL.canParse(url)) return null;
  const { hostname } = new URL(url);
  return /^(?!-)[a-z0-9-]+(\.[a-z0-9-]+)*\.[a-z][a-z0-9-]*$/.test(hostname) ? hostname : null;
}
