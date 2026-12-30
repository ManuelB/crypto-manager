/**
 * Local copy of Base Sepolia with a built-in bundler, for development and end-to-end tests.
 * EURC, the EntryPoint and the smart wallet factory are the real contracts from the test network.
 *
 * Extra method: dev_fund(address, euro) gives an address 1 ETH and that much EURC.
 */
import { createServer } from 'node:http';
import { network } from 'hardhat';
import { encodeAbiParameters, erc20Abi, keccak256, numberToHex, pad, parseEventLogs, toHex, type Address, type Hex } from 'viem';
import { entryPoint06Abi, entryPoint06Address } from 'viem/account-abstraction';

const PORT = Number(process.env.PORT ?? 8545);
const EURC: Address = '0x808456652fdb597867f38412077A9182bf77359F';
/** Storage slot of the balances in Circle's token contract */
const EURC_BALANCES_SLOT = 9n;

const { viem, provider } = await network.create({ network: 'fork', chainType: 'op' });
const client = await viem.getPublicClient();
const [relayer] = await viem.getWalletClients();
const receipts = new Map<Hex, Hex>();

interface UserOperation {
  sender: Address; nonce: Hex; initCode?: Hex; callData: Hex; callGasLimit: Hex; verificationGasLimit: Hex;
  preVerificationGas: Hex; maxFeePerGas: Hex; maxPriorityFeePerGas: Hex; paymasterAndData?: Hex; signature: Hex;
}

const unpack = (op: UserOperation) => ({
  sender: op.sender, nonce: BigInt(op.nonce), initCode: op.initCode ?? '0x', callData: op.callData,
  callGasLimit: BigInt(op.callGasLimit), verificationGasLimit: BigInt(op.verificationGasLimit), preVerificationGas: BigInt(op.preVerificationGas),
  maxFeePerGas: BigInt(op.maxFeePerGas), maxPriorityFeePerGas: BigInt(op.maxPriorityFeePerGas), paymasterAndData: op.paymasterAndData ?? '0x', signature: op.signature,
}) as const;

const methods: Record<string, (params: any[]) => Promise<unknown>> = {
  eth_supportedEntryPoints: async () => [entryPoint06Address],
  eth_estimateUserOperationGas: async () => ({
    preVerificationGas: toHex(60_000), verificationGasLimit: toHex(1_500_000), callGasLimit: toHex(6_000_000),
  }),
  async eth_sendUserOperation([op]) {
    const entryPoint = { address: entryPoint06Address, abi: entryPoint06Abi } as const;
    const hash = await client.readContract({ ...entryPoint, functionName: 'getUserOpHash', args: [unpack(op)] });
    const tx = await relayer.writeContract({ ...entryPoint, functionName: 'handleOps', args: [[unpack(op)], relayer.account.address], gas: 12_000_000n });
    receipts.set(hash, tx);
    return hash;
  },
  async eth_getUserOperationReceipt([hash]) {
    const tx = receipts.get(hash);
    if (!tx) return null;
    const receipt: any = await provider.request({ method: 'eth_getTransactionReceipt', params: [tx] });
    const event = parseEventLogs({ abi: entryPoint06Abi, eventName: 'UserOperationEvent', logs: receipt.logs }).find((l) => l.args.userOpHash === hash)!;
    const { sender, nonce, success, actualGasCost, actualGasUsed } = event.args;
    return {
      userOpHash: hash, entryPoint: entryPoint06Address, sender, nonce: toHex(nonce), success,
      actualGasCost: toHex(actualGasCost), actualGasUsed: toHex(actualGasUsed), logs: receipt.logs, receipt,
    };
  },
  async dev_fund([address, euro]) {
    await provider.request({ method: 'hardhat_setBalance', params: [address, numberToHex(10n ** 18n)] });
    const slot = keccak256(encodeAbiParameters([{ type: 'address' }, { type: 'uint256' }], [address, EURC_BALANCES_SLOT]));
    await provider.request({ method: 'hardhat_setStorageAt', params: [EURC, slot, pad(numberToHex(BigInt(euro) * 1_000_000n))] });
    const balance = await client.readContract({ address: EURC, abi: erc20Abi, functionName: 'balanceOf', args: [address] });
    if (balance !== BigInt(euro) * 1_000_000n) throw new Error('Could not set the EURC balance');
    return true;
  },
};

async function answer({ id, method, params = [] }: { id: number; method: string; params?: any[] }) {
  try {
    const result = method in methods ? await methods[method]!(params) : await provider.request({ method, params });
    return { jsonrpc: '2.0', id, result: result ?? null };
  } catch (error: any) {
    return { jsonrpc: '2.0', id, error: { code: error.code ?? -32_000, message: error.message, data: error.data } };
  }
}

createServer((request, response) => {
  let body = '';
  request.on('data', (chunk) => { body += chunk; });
  request.on('end', async () => {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', '*');
    if (request.method !== 'POST') return response.end();
    const json = JSON.parse(body);
    response.setHeader('Content-Type', 'application/json');
    response.end(JSON.stringify(Array.isArray(json) ? await Promise.all(json.map(answer)) : await answer(json)));
  });
}).listen(PORT, '127.0.0.1', () => console.log(`Chain and bundler running at http://localhost:${PORT}`));

await new Promise(() => {});
