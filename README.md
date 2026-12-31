# Crypto Manager

**Open the app: https://manuelb.github.io/crypto-manager/**

Statistics, leaderboards, an affiliate program, contests and donations for browser games. There is no server and no account: a passkey signs you in, opens your encrypted data and confirms payments.

| Area | What it does |
| --- | --- |
| Overview, Leaderboard | Games deposit encrypted data with a small SDK, only you can read it. While the app is open, new data appears within a second |
| Public leaderboard | The best results of all players, live for everyone and without a server. They get there by themselves, as "Player 3f2a9" or under a pseudonym. You can hide unsuitable names |
| Feedback | What players say or write, encrypted. Listen to it, turn it into text on your own device, and copy it as Markdown for a coding agent, clearly marked as the words of strangers |
| Affiliates | Whoever sends players with `?ref=<their address>` gets a commission |
| Contests | Prize money is locked in a smart contract, for the most points or the most traffic in a month |
| Donations | Collect for an organization that claims the money with the key of its TLS certificate. After 90 days the rest goes to an address of your choice |

Why it is built this way is explained in the [architecture decision records](docs/adr/README.md). How to connect a game: [docs/integration.md](docs/integration.md).

> **Status:** the contracts are tested but not audited. The app starts on the test network Base Sepolia. It has not been used with real money, real devices or the public payment services yet.

## Try it out

You need Node.js 22.18 or newer.

```sh
npm install
npm run dev        # http://localhost:5180
```

Choose "Set up" and write down the recovery words. Then open the test game in the settings to send the first data. Games appear by themselves as soon as they send something.

To work without the internet services, start a relay and a copy of the chain in two more terminals:

```sh
npm install --prefix contracts
npm run dev:relay                                  # ws://localhost:7447
npm run dev:chain                                  # http://localhost:8545, copy of Base Sepolia
VITE_RELAYS=ws://localhost:7447 npm run dev
node scripts/seed.mjs <your npub>                  # made-up data
```

Then enter `http://localhost:8545` as the RPC and bundler address in the settings.

## Commands

| Command | Purpose |
| --- | --- |
| `npm run build` | Type check, app and SDK, result in `dist/` |
| `npm test` | Unit tests |
| `npm run test:contracts` | Contract tests, including real and forged certificates |
| `npm run test:e2e` | Plays through everything in Chrome. Needs Google Chrome, OpenSSL and internet access |
| `npm run contracts` | Compiles the contracts and updates `src/app/chain/generated.ts` |

## Publishing

Every push to `main` runs the unit tests and publishes the app on GitHub Pages ([workflow](.github/workflows/pages.yml)). To run your own copy, fork the repository and set "Source" to "GitHub Actions" under Settings, Pages. `dist/` consists of static files and also works on any other web server.

## Before real money is involved

- **Use a domain of its own.** A passkey only works on the domain it was created on, and every page on that domain can ask for it. All projects of an account share `<account>.github.io` ([details](docs/adr/0008-hosting.md)).
- Add a second passkey on another device, and try everything on the test network first. Free test money: [EURC](https://faucet.circle.com), and ETH from a Base Sepolia faucet.
- Have the contracts audited, above all `X509.sol`, which decides who gets donations.
- Scores and visits can be forged, on the public leaderboard as well. Look at the results before you confirm winners.
- Clarify the legal side: consent for data of children, rules and taxes for contests, collecting donations in someone else's name.

## Layout

```
src/sdk        SDK for games: statistics, feedback and public leaderboard
src/app        The manager
src/donate     Public donation page
src/shared     Data formats used by SDK and manager
contracts      Smart contracts and their tests
e2e            End-to-end test
```
