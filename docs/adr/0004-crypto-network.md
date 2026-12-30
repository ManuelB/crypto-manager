# 0004: Crypto network

- Status: accepted
- Date: 2026-12-30

## Context

Affiliates get commissions, contest winners get prizes, and organizations get donations. Amounts are small (cents to 100 €) and quoted in euros. The first idea was Solana. Base was named as an alternative because passkeys work there directly.

## Options

| | Base | Solana |
| --- | --- | --- |
| Verify a passkey signature | Precompile for P-256. The Coinbase Smart Wallet contracts already accept passkeys as owners | Precompile for P-256 since 2025, but a program of your own has to use it as a wallet |
| Ready-made passkey wallet | Coinbase Smart Wallet, in wide use, supported by the viem library | LazorKit, small project ([repository](https://github.com/lazor-kit/program-v2)) |
| Who pays the fee | The wallet itself through a bundler; public ones exist | A separate fee payer, so a server or service |
| Euro stablecoin | EURC by Circle | EURC by Circle |
| Fee per payment | Fractions of a cent up to a few cents | Fractions of a cent |
| Contracts | Solidity, audited building blocks by OpenZeppelin | Rust with Anchor |
| Check a TLS certificate in a contract ([0007](0007-donations.md)) | RSA through the `modexp` precompile | No ready-made check, it would have to be built |

The other Ethereum networks (Arbitrum, Optimism, Polygon) are technically close to Base. Base has the advantage that EURC is issued there natively and that exchanges pay out to it.

Euro amounts rule out ETH and SOL as prize money because their rates move. USDC would be a dollar.

## Decision

**Base with EURC. The wallet is a Coinbase Smart Wallet, owned by the app's own passkey.**

- The app talks to the public wallet contracts directly through viem. Coinbase's own sign-in is not involved ([0002](0002-admin-identity.md)).
- Payments go through a bundler. Public endpoints by Pimlico are the default, others can be entered.
- Our contracts have no owner and no admin functions, and nobody can update them. Their address follows from their code, so the app needs no configuration.
- **The test network Base Sepolia is the default.** Switching to real money is a deliberate step in the settings.

## Consequences

- One passkey prompt confirms a payment, no matter how many affiliates it covers.
- **Affiliates and winners need a Base address (0x…). Solana addresses do not work.** This differs from the original wish. Phantom and many exchanges can also receive on Base.
- The wallet needs a little ETH for fees in addition to EURC.
- Payments are public and final. The affiliate addresses, amounts and winners can be seen by anyone.
- The contracts have tests but **no independent audit**. Keep only as much money in them as you could bear to lose.
- Circle can freeze EURC at an address.
- The public bundler and RPC endpoints promise no availability. Regular operation needs an account of your own with a provider.

Sources: [EURC addresses](https://developers.circle.com/stablecoins/eurc-contract-addresses), [passkeys on Solana](https://xroot.dev/blog/solana-passkeys-secp256r1-webauthn), [limits of the Solana precompile](https://devrels.xyz/articles/passkeys-on-solana-secp256r1).

## Revisit when

- most affiliates ask for Solana, or
- Solana gets a passkey wallet that is widely used and works without a server.
