import { createPublicClient, formatUnits, http, parseUnits, type Chain, type PublicClient } from 'viem';
import { base, baseSepolia } from 'viem/chains';
import type { Access, NetworkId } from '../data/settings';

interface Network {
  name: string;
  chain: Chain;
  /** EURC by Circle, 1 EURC = 1 euro */
  euro: `0x${string}`;
  rpcUrl: string;
  bundlerUrl: string;
  explorer: string;
  test: boolean;
}

export const NETWORKS: Record<NetworkId, Network> = {
  baseSepolia: {
    name: 'Base Sepolia (test network)',
    chain: baseSepolia,
    euro: '0x808456652fdb597867f38412077A9182bf77359F',
    rpcUrl: 'https://sepolia.base.org',
    bundlerUrl: 'https://public.pimlico.io/v2/84532/rpc',
    explorer: 'https://sepolia.basescan.org',
    test: true,
  },
  base: {
    name: 'Base (real money)',
    chain: base,
    euro: '0x60a3E35Cc302bFA44Cb288Bc5a4F316Fdb1adb42',
    rpcUrl: 'https://mainnet.base.org',
    bundlerUrl: 'https://public.pimlico.io/v2/8453/rpc',
    explorer: 'https://basescan.org',
    test: false,
  },
};

const EURO_DECIMALS = 6;
export const toUnits = (euro: number): bigint => parseUnits(euro.toFixed(2), EURO_DECIMALS);
export const toEuro = (units: bigint): number => Number(formatUnits(units, EURO_DECIMALS));

export function networkOf({ network, rpcUrl, bundlerUrl }: Access): Network {
  const preset = NETWORKS[network];
  return { ...preset, rpcUrl: rpcUrl || preset.rpcUrl, bundlerUrl: bundlerUrl || preset.bundlerUrl };
}

export function publicClient(access: Access): PublicClient {
  const { chain, rpcUrl } = networkOf(access);
  return createPublicClient({ chain, transport: http(rpcUrl), batch: { multicall: true } });
}
