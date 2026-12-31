# 0001: Browser-reachable storage

- Status: accepted, extended by [0012](0012-relay-failover.md)
- Date: 2026-12-30

## Context

Browser games often run as static pages without a server. Their players' browsers have to deposit small pieces of tracking data somewhere, and the admin has to find them there later, also only with a browser. The game may contain a public key, but no secret: anything in the page can be read by everyone.

So there are two different jobs:

1. **Inbox:** anonymous browsers write thousands of small records, and one person reads them all.
2. **Archive:** a finished month is kept for years and can be referenced by a payment.

## Options

| Option | Write from a browser without account or secret | Find new records | Keeps data | Verdict |
| --- | --- | --- | --- | --- |
| IPFS with a pinning service (Pinata) | No. Uploads need an API key, or a server that signs upload links ([docs](https://docs.pinata.cloud/files/presigned-urls.md)) | No. A CID must be known first, there is no inbox | As long as someone pays for pinning | Good archive, no inbox |
| IPFS with Storacha (formerly web3.storage) | It had delegations made for this | – | – | Shut down in 2026, the site now redirects to a paid S3 service |
| Own IPFS node in the browser (Helia) | Yes | No | Only while the player's tab is open | Unusable for short visits |
| Nostr relays | Yes, by WebSocket with a throwaway key | Yes, by recipient key and time | Weeks to months, without a guarantee | **Good inbox** |
| Arweave | Costs money per write | Yes, by tag | Forever | Conflicts with the right to erasure |
| Events on Base | Every player would need a wallet and gas | Yes | Forever, public | Conflicts with erasure, costs per event |
| Own server | Yes | Yes | Yes | Contradicts the goal of a decentralized tool |

Two findings weighed against relying on IPFS alone. Storacha was the only service with permissions made for browsers, and it is gone. And the team that maintained the main IPFS implementations and the public gateways ended that work on 30 September 2026 ([announcement](https://discuss.ipfs.tech/t/what-happens-to-ipfs-maintenance-and-public-infrastructure-after-september-30/20324)).

I tried seven public relays with three encrypted throwaway events each. nos.lol, relay.primal.net, nostr.mom, offchain.pub and relay.snort.social accepted and returned all of them. relay.nostr.net returned only some kinds, and relay.damus.io was down.

## Decision

**Nostr relays are the inbox, content-addressed files are the archive.**

- The SDK bundles events into packets, encrypts them to the admin's public key ([0003](0003-encryption.md)) and sends them to four relays: nos.lol, relay.primal.net, nostr.mom and offchain.pub. One accepting relay is enough; until then the packet waits in the browser and is sent again on the next visit.
- Packets carry an expiry date of 100 days, which covers one monthly contest and its evaluation.
- The manager reads all relays, verifies signatures, drops duplicates and keeps its own copy in IndexedDB.
- While it is open, it also keeps a subscription on every relay, so new packets appear at once. Relays only push what arrives from then on. After every new connection the manager therefore fetches the last seven days again.
- An archive is one compressed file per month with the original, still encrypted packets. Its name is its IPFS CID. It is created with every payout, and the CID goes on the chain as evidence.
- Uploading archives to IPFS through Pinata is optional and needs the admin's own API key. The free plan has 1 GB and 500 files ([pricing](https://pinata.cloud/pricing)).

## Consequences

- No server, no account and no cost for collecting data.
- Real time is possible. The four relays delivered new packets within 0.1 to 0.6 seconds, and the connections were stable during a test of 70 seconds.
- Relays are run by volunteers and promise nothing. Data that is not fetched in time can be lost. Open the manager at least every few weeks.
- Everyone can see that packets arrive for this public key, how many, when and how large they are. The content stays unreadable.
- Everyone can send packets to this key, including forged ones. See [0006](0006-contests-and-cheating.md).
- Relays limit the rate per IP address (nos.lol: 100 events in 10 seconds). That is no problem for players at home, but could be for a whole school behind one address.
- Without the Pinata key, the archive exists only as a file on the admin's disk.

## Revisit when

- fewer than three of the four relays accept packets, or
- a month has more than about 50,000 packets, because loading them into the browser then takes too long, or
- a storage service offers write-only permissions that can safely be placed in a public page.
