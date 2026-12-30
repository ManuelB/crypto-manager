# Crypto Manager

Statistics, leaderboards, an affiliate program, contests and donations for browser games. There is no server and no account: a passkey signs you in, opens your encrypted data and confirms payments.

| Area | What it does |
| --- | --- |
| Overview, Leaderboard | Games deposit encrypted data with a small SDK, only you can read it |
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

Choose "Set up", write down the recovery words, and open the test game from the settings to send the first data.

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

## Going live

1. **Choose the address first.** The passkey only works on the domain it was created on. Use a domain or subdomain of its own, not `manuelb.github.io`: scripts of the games there could ask for the same passkey.
2. Upload `dist/`. It consists of static files.
3. Set up the app, and add a second passkey on another device.
4. Try everything on the test network. Free test money: [EURC](https://faucet.circle.com), and ETH from a Base Sepolia faucet.
5. Switch to "Base (real money)" in the settings. Send a little ETH for fees and the EURC you need right now to the wallet.

## Before real money is involved

- Have the contracts audited, above all `X509.sol`, which decides who gets donations.
- Scores and visits can be forged. Look at the results before you confirm winners.
- Clarify the legal side: consent for data of children, rules and taxes for contests, collecting donations in someone else's name.

## Layout

```
src/sdk        Tracking SDK for games
src/app        The manager
src/donate     Public donation page
src/shared     Data format used by SDK and manager
contracts      Smart contracts and their tests
e2e            End-to-end test
```
