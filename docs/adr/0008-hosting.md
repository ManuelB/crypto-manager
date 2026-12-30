# 0008: Hosting on GitHub Pages

- Status: accepted
- Date: 2026-12-30

## Context

The manager consists of static files and should be available on the web directly from its repository. A passkey belongs to the host name of the page ([0002](0002-admin-identity.md)), so the choice of address also decides who can ask for the passkey.

## Options

| Option | For | Against |
| --- | --- | --- |
| **GitHub Pages at the address of the account** | Free, no setup, deployed with every push | All projects of the account share one host name |
| GitHub Pages with a domain of its own | Same convenience, a host name just for the manager | Needs a domain and a DNS entry |
| IPFS gateway | Decentralized | Address changes with every version or depends on a gateway |
| Own server | Full control, security headers | Has to be maintained |

## Decision

**GitHub Pages at `https://manuelb.github.io/crypto-manager/`.** Every push to `main` runs the unit tests, builds the app and publishes it.

## Consequences

- Anyone can use the manager there with a passkey of their own. The data of different people stays separate.
- **Every other page on `manuelb.github.io` could ask for the same passkey** and use its secret if the user confirms the prompt. This is acceptable on the test network. The app warns about it before switching to real money on a `github.io` address.
- Before real money is involved, the manager needs a domain of its own. GitHub Pages supports that in the settings of the repository. Afterwards sign in with the recovery words and create a new passkey, because the old one does not work on the new address.
- Whoever can push to the repository can change what users run. The account needs two-factor authentication.
- GitHub Pages cannot send security headers. The Content Security Policy is therefore part of the pages, and protection against being embedded in other pages is missing.

## Revisit when

- the manager handles real money, or
- a domain for it exists.
