import { concat, encodeDeployData, getContractAddress, zeroHash, type Address, type Call } from 'viem';
import type { Settings } from '../data/settings';
import { affiliatePayoutsBytecode, contestsBytecode, donationsAbi, donationsBytecode } from './generated';
import { publicClient } from './networks';
import { ROOTS } from './roots';

/**
 * A well-known helper contract with the same address on every network. It makes the address of our contracts depend
 * on their bytecode alone: it does not matter who deploys them, and the app needs no configuration.
 */
const DEPLOYER = '0x4e59b44847b379578588920cA78FbF26c0B4956C';

const contract = (initCode: `0x${string}`): { address: Address; initCode: `0x${string}` } =>
  ({ initCode, address: getContractAddress({ opcode: 'CREATE2', from: DEPLOYER, salt: zeroHash, bytecode: initCode }) });

const testRoot = import.meta.env.VITE_TEST_ROOT as `0x${string}` | undefined;

export const CONTRACTS = {
  contests: contract(contestsBytecode),
  affiliatePayouts: contract(affiliatePayoutsBytecode),
  donations: contract(encodeDeployData({ abi: donationsAbi, bytecode: donationsBytecode, args: [[...ROOTS, ...(testRoot ? [testRoot] : [])]] })),
};

export type ContractName = keyof typeof CONTRACTS;

export async function isDeployed(settings: Settings, name: ContractName): Promise<boolean> {
  return Boolean(await publicClient(settings).getCode({ address: CONTRACTS[name].address }));
}

/** Calls that deploy missing contracts. Empty if everything is there. */
export async function missingDeployments(settings: Settings, names = Object.keys(CONTRACTS) as ContractName[]): Promise<Call[]> {
  const deployed = await Promise.all(names.map((name) => isDeployed(settings, name)));
  return names.filter((_, i) => !deployed[i]).map((name) => ({ to: DEPLOYER, data: concat([zeroHash, CONTRACTS[name].initCode]) }));
}
