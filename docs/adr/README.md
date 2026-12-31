# Architecture decision records

Each record answers four questions: what had to be decided, which options there were, what was chosen and what that costs.

| No. | Decision | Status |
| --- | --- | --- |
| [0001](0001-storage.md) | Games deposit data on Nostr relays, archives go to a file or IPFS | accepted, extended by 0012 |
| [0002](0002-admin-identity.md) | An admin is a passkey, with twelve recovery words as a backup | accepted |
| [0003](0003-encryption.md) | Data is encrypted to one inbox key, which passkeys unlock through PRF | accepted, extended by 0011 and 0013 |
| [0004](0004-crypto-network.md) | Payments and contracts run on Base, in EURC | accepted |
| [0005](0005-visualization.md) | Charts are drawn with Vega-Lite | accepted |
| [0006](0006-contests-and-cheating.md) | The admin confirms the winners, the contract holds the money | accepted |
| [0007](0007-donations.md) | Organizations claim donations with a certificate the contract checks itself | accepted |
| [0008](0008-hosting.md) | The app is published on GitHub Pages | accepted |
| [0009](0009-public-leaderboard.md) | Public leaderboards consist of Nostr events signed by the players | accepted, partly replaced by 0011 |
| [0010](0010-games-appear-by-themselves.md) | Games and boards appear with their first data, the settings only refine them | accepted |
| [0011](0011-player-keys.md) | The browser makes a key pair for every player, for leaderboard and statistics | accepted, extended by 0013 |
| [0012](0012-relay-failover.md) | When a relay refuses, for example with HTTP 429, the next one takes over | accepted |
| [0013](0013-feedback.md) | Feedback of players, with recordings, travels in the packets of the statistics | accepted |

Records are not edited once accepted; a new record replaces an old one.
