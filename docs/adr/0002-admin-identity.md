# 0002: Identity of admins

- Status: accepted
- Date: 2026-12-30

## Context

The admin needs an identity that does three things: sign in, open encrypted data and authorize payments. There is no server that could check a password or reset one. The wish was a public/private key pair, for example a passkey.

## Options

| Option | Sign in | Decrypt | Pay | Drawback |
| --- | --- | --- | --- | --- |
| **One passkey for everything** | Yes | Through the PRF extension | Base verifies passkey signatures | Not every device supports PRF |
| Browser wallet (MetaMask, Phantom) | Signature | Only with workarounds, by deriving a key from a signature | Yes | Extension required, seed phrase as the daily risk, poor on phones |
| Coinbase's Base Account | Yes, by passkey | No, the passkey belongs to Coinbase's domain and gives this app no key | Yes | Two identities, depends on a service whose SDK is being renamed and moved |
| Key pair in a file or in localStorage | Yes | Yes | Yes | Every script on the page and every copy of the disk has the money |
| Login service (Google, Auth0) | Yes | No | No | Central, needs a server |

## Decision

**One passkey of our own does all three jobs.** Twelve recovery words back it up.

- At setup the app creates a passkey and twelve BIP-39 words. The words are shown once and one of them is asked for.
- Signing in means asking the passkey for its PRF secret. From it the app derives where the encrypted keyring is stored and how to open it ([0003](0003-encryption.md)).
- The wallet is a smart wallet owned by the passkey ([0004](0004-crypto-network.md)). The second owner is an ordinary address derived from the recovery words.
- More passkeys can be added. Each opens the data at once, but can only pay after an existing owner has authorized it on the chain.
- Nothing secret is stored. After reloading the page you sign in again.

## Consequences

- Nothing to remember, nothing to install, and phishing sites get nothing: a passkey only works on the address it was created for.
- For the same reason **the app is tied to its address**. After moving to another domain, sign in with the recovery words and create a new passkey. Choose the final address before real money is involved.
- The address should not be shared with other pages. `manuelb.github.io` also hosts the games, and every script there could ask for this passkey. The manager needs a domain or subdomain of its own.
- Whoever has the twelve words has data and money. They belong on paper.
- Losing all passkeys and the words means losing everything. Nobody can reset it.
- There is one admin. Several people would have to share the inbox key, for which there is no user interface yet.

## Revisit when

- a second person needs access with fewer rights, or
- the Pimlico or Coinbase contracts used here lose support.
