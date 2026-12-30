import hardhatToolboxViem from '@nomicfoundation/hardhat-toolbox-viem';
import { defineConfig } from 'hardhat/config';

export default defineConfig({
  plugins: [hardhatToolboxViem],
  paths: { sources: './src', tests: { nodejs: './test' } },
  networks: {
    // In-memory copy of Base Sepolia, for scripts/dev-chain.ts. With a fixed block, Hardhat keeps what it has loaded on disk.
    fork: {
      type: 'edr-simulated', chainType: 'op', chainId: 84532,
      forking: { url: 'https://sepolia.base.org', ...(process.env.FORK_BLOCK ? { blockNumber: Number(process.env.FORK_BLOCK) } : {}) },
    },
  },
  // The copy starts at a recent block, so earlier rule changes of the chain do not matter.
  chainDescriptors: { 84532: { name: 'Base Sepolia', chainType: 'op', hardforkHistory: { isthmus: { blockNumber: 0 } } } },
  solidity: {
    version: '0.8.28',
    settings: {
      optimizer: { enabled: true, runs: 1000 },
      evmVersion: 'cancun',
      // Without the metadata hash the bytecode is the same on every computer, and so are the contract addresses.
      metadata: { bytecodeHash: 'none', appendCBOR: false },
    },
  },
});
