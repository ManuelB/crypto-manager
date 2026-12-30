import { erc20Abi, http, parseAbi, type Address, type Call } from 'viem';
import {
  createBundlerClient, toCoinbaseSmartAccount, toWebAuthnAccount, type SmartAccount, type WebAuthnAccount,
} from 'viem/account-abstraction';
import type { LocalAccount } from 'viem/accounts';
import type { Settings, WalletInfo } from '../data/settings';
import { networkOf, publicClient } from './networks';

const walletAbi = parseAbi([
  'function nextOwnerIndex() view returns (uint256)',
  'function ownerAtIndex(uint256 index) view returns (bytes)',
  'function addOwnerPublicKey(bytes32 x, bytes32 y)',
]);

/** Position of the recovery address in the list of owners, fixed at creation */
const RECOVERY_INDEX = 1;

export class WalletError extends Error {}

const passkeySigner = (id: string, publicKey: `0x${string}`) => toWebAuthnAccount({ credential: { id, publicKey }, rpId: location.hostname });

/** The address is known from the start, even though the wallet is only created with the first payment. */
export async function walletAddress(settings: Settings): Promise<Address> {
  const account = await smartAccount(settings, requireWallet(settings), null, 0);
  return account.address;
}

async function smartAccount(settings: Settings, wallet: WalletInfo, signer: WebAuthnAccount | LocalAccount | null, index: number): Promise<SmartAccount> {
  const owners: (WebAuthnAccount | LocalAccount | Address)[] = [passkeySigner('', wallet.firstPublicKey), wallet.recoveryAddress];
  const client = publicClient(settings);
  const { address } = await toCoinbaseSmartAccount({ client, owners, version: '1.1' });
  if (!signer) return toCoinbaseSmartAccount({ client, owners, version: '1.1', address });
  if (index >= owners.length) {
    // Passkeys authorized later come after the first two. There can be gaps in between.
    return toCoinbaseSmartAccount({ client, owners: [...owners, ...Array.from({ length: index - owners.length }, () => wallet.recoveryAddress), signer], ownerIndex: index, address, version: '1.1' });
  }
  owners[index] = signer;
  return toCoinbaseSmartAccount({ client, owners, ownerIndex: index, address, version: '1.1' });
}

/** Position of a passkey in the list of owners, or null if it is not authorized */
async function ownerIndex(settings: Settings, address: Address, wallet: WalletInfo, publicKey: `0x${string}`): Promise<number | null> {
  if (publicKey === wallet.firstPublicKey) return 0;
  const client = publicClient(settings);
  if (!(await client.getCode({ address }))) return null;
  const count = await client.readContract({ address, abi: walletAbi, functionName: 'nextOwnerIndex' });
  const owners = await Promise.all(Array.from({ length: Number(count) }, (_, i) =>
    client.readContract({ address, abi: walletAbi, functionName: 'ownerAtIndex', args: [BigInt(i)] })));
  const index = owners.findIndex((o) => o.toLowerCase() === publicKey.toLowerCase());
  return index < 0 ? null : index;
}

export interface WalletState {
  address: Address;
  /** Can the passkey of this session make payments? */
  canSign: boolean;
  /** For fees, in wei */
  eth: bigint;
  /** Euros with six decimals */
  euro: bigint;
}

export async function walletState(settings: Settings, passkeyId: string | null): Promise<WalletState> {
  const wallet = requireWallet(settings);
  const address = await walletAddress(settings);
  const client = publicClient(settings);
  const passkey = wallet.passkeys.find((p) => p.id === passkeyId);
  const [eth, euro, index] = await Promise.all([
    client.getBalance({ address }),
    client.readContract({ address: networkOf(settings).euro, abi: erc20Abi, functionName: 'balanceOf', args: [address] }),
    passkey ? ownerIndex(settings, address, wallet, passkey.publicKey) : null,
  ]);
  return { address, canSign: index !== null, eth, euro };
}

/** Runs all calls together, confirmed with one passkey prompt. If one fails, nothing happens. */
export async function sendWithPasskey(settings: Settings, passkeyId: string | null, calls: Call[]): Promise<`0x${string}`> {
  const wallet = requireWallet(settings);
  const passkey = wallet.passkeys.find((p) => p.id === passkeyId);
  if (!passkey) throw new WalletError('You need a passkey to pay. Create one in the settings.');
  const index = await ownerIndex(settings, await walletAddress(settings), wallet, passkey.publicKey);
  if (index === null) throw new WalletError('This passkey is not authorized for the wallet yet. You can do that in the settings.');
  return send(settings, await smartAccount(settings, wallet, passkeySigner(passkey.id, passkey.publicKey), index), calls);
}

/** Authorizes a passkey with the recovery address. It can pay from then on. */
export async function authorizeWithWords(settings: Settings, passkeyId: string, recovery: LocalAccount): Promise<`0x${string}`> {
  const wallet = requireWallet(settings);
  if (recovery.address !== wallet.recoveryAddress) throw new WalletError('These recovery words do not belong to this wallet.');
  const account = await smartAccount(settings, wallet, recovery, RECOVERY_INDEX);
  return send(settings, account, [addOwnerCall(account.address, wallet, passkeyId)]);
}

/** Authorizes another passkey with the one that is signed in. */
export async function authorizeWithPasskey(settings: Settings, currentId: string, newId: string): Promise<`0x${string}`> {
  const wallet = requireWallet(settings);
  return sendWithPasskey(settings, currentId, [addOwnerCall(await walletAddress(settings), wallet, newId)]);
}

function addOwnerCall(to: Address, wallet: WalletInfo, passkeyId: string): Call {
  const passkey = wallet.passkeys.find((p) => p.id === passkeyId);
  if (!passkey) throw new WalletError('Unknown passkey.');
  const x: `0x${string}` = `0x${passkey.publicKey.slice(2, 66)}`;
  const y: `0x${string}` = `0x${passkey.publicKey.slice(66)}`;
  return { to, abi: walletAbi, functionName: 'addOwnerPublicKey', args: [x, y] } as Call;
}

async function send(settings: Settings, account: SmartAccount, calls: Call[]): Promise<`0x${string}`> {
  const { chain, bundlerUrl } = networkOf(settings);
  const client = publicClient(settings);
  const bundler = createBundlerClient({
    account,
    chain,
    client,
    transport: http(bundlerUrl),
    userOperation: {
      async estimateFeesPerGas({ bundlerClient }) {
        try {
          // Pimlico announces its minimum price through a method of its own. Other bundlers do not know it.
          const price = await bundlerClient.request<{ Method: string; Parameters?: undefined; ReturnType: { fast: Record<'maxFeePerGas' | 'maxPriorityFeePerGas', `0x${string}`> } }>(
            { method: 'pimlico_getUserOperationGasPrice' }, { retryCount: 0 });
          return { maxFeePerGas: BigInt(price.fast.maxFeePerGas), maxPriorityFeePerGas: BigInt(price.fast.maxPriorityFeePerGas) };
        } catch {
          const { maxFeePerGas, maxPriorityFeePerGas } = await client.estimateFeesPerGas();
          return { maxFeePerGas: maxFeePerGas * 2n, maxPriorityFeePerGas: maxPriorityFeePerGas * 2n };
        }
      },
    },
  });
  const hash = await bundler.sendUserOperation({ calls });
  const { success, reason, receipt } = await bundler.waitForUserOperationReceipt({ hash, timeout: 90_000 });
  if (!success) throw new WalletError(`The chain rejected the payment${reason ? `: ${reason}` : '.'}`);
  return receipt.transactionHash;
}

function requireWallet(settings: Settings): WalletInfo {
  if (!settings.wallet) throw new WalletError('No wallet is known for these recovery words. Check your internet connection and sign in again.');
  return settings.wallet;
}
