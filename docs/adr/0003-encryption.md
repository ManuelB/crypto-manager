# 0003: Encryption of the data

- Status: accepted, extended by [0011](0011-player-keys.md)
- Date: 2026-12-30

## Context

Tracking data is stored on relays that anyone can read ([0001](0001-storage.md)). It contains nicknames and scores, partly from children, and wallet addresses. Games know only a public key. The admin wants to read the data with a passkey, on every device and also years later.

A passkey cannot decrypt. It can only sign and, with the PRF extension, compute a secret that is always the same for the same input. A symmetric secret is no use in a game page, so a separate key pair is needed.

## Options

| Option | Assessment |
| --- | --- |
| Use the PRF secret directly as the data key | Losing the passkey means losing all data, and a second passkey can never read old data. Yubico advises against it as the only key ([guide](https://developers.yubico.com/WebAuthn/Concepts/PRF_Extension/Developers_Guide_to_PRF.html)) |
| **Key pair for the data, wrapped once per passkey** | Several passkeys and recovery words open the same data. A new passkey does not require encrypting anything again |
| Key derived from a wallet signature | Works only if the wallet signs deterministically. Smart wallets with passkeys do not |
| Password | Weak, and one more thing to remember |
| Encryption by a service (Lit, KMS) | Depends on a provider, against the goal |

For the packet format itself I chose between NIP-44, the standard of the relays used here, and HPKE. NIP-44 uses well-known building blocks (secp256k1, HKDF, ChaCha20, HMAC-SHA256), has been audited and is part of the library that is needed anyway.

## Decision

**One inbox key pair. Passkeys and recovery words are only ways to open it.**

```
passkey --PRF--> secret --HKDF--+--> locator key   (where the keyring is stored on the relays)
                                +--> box key       (opens the keyring, AES-256-GCM)
                                          |
12 recovery words --HKDF------------------+--> inbox key (secp256k1)
                                                    |
game: throwaway key + public inbox key --NIP-44--> packet
```

| Data | Encrypted with | Stored |
| --- | --- | --- |
| Packets from games | NIP-44 to the inbox key, a new sender key for every page view | Relays, archive |
| Copy in the browser | AES-256-GCM, key derived from the inbox key | IndexedDB |
| Settings | NIP-44 to oneself | Relays, localStorage |
| Inbox key | AES-256-GCM, once per passkey | Relays, localStorage |

The input for PRF is a fixed value, because before signing in nobody knows which passkey will be used.

## Consequences

- Relays, Pinata and anyone who finds an archive see only ciphertext.
- Whoever gets the inbox key can read all past data. There is no forward secrecy: the admin has to be able to read old archives.
- PRF decides on which devices the app works. According to the sources below it runs with Google Password Manager on Android and with iCloud Keychain from iOS 18 and macOS 15. iOS 18.0 to 18.3 had an error that could destroy data; use 18.4 or newer. Windows Hello supports it only on Windows 11 with the update from February 2026, Windows 10 does not. The app says so if a passkey lacks PRF.
- Some devices return the secret only when signing in, not when creating the passkey. The app then asks twice.
- The passkey prompt is needed once per session. After that the inbox key is in memory, and a malicious script on this page could take it. That is why the Content Security Policy only allows scripts from the app's own address.

Sources: [Corbado on PRF support](https://www.corbado.com/blog/passkeys-prf-webauthn), [risks of PRF encryption](https://lilting.ch/en/articles/passkeys-prf-extension-encryption-risk). I have tested with the virtual authenticator of Chrome, not with real devices.

## Revisit when

- passkeys can decrypt directly, or
- data has to be shared with several people, or
- quantum computers that break secp256k1 come within reach: archives are kept for years.
