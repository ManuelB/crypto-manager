# 0013: Feedback of players, with recordings, travels in the packets of the statistics

- Status: accepted
- Date: 2026-12-31
- Extends [0003](0003-encryption.md) and [0011](0011-player-keys.md)

## Context

Players should be able to say or write what is wrong with a game, and the admin should be able to pass it on to a coding agent right away. An agent reads text, but does not hear. Many players are children, so a voice must not reach anyone but the admin.

These facts shape the solution:

- **Relays refuse large events.** Often the limit is 64 KB, and NIP-44 takes at most 65,535 bytes of text as well. It also pads: between 32 and 64 KB in steps of 8 KB. A packet is encrypted once but encoded as Base64 twice, which makes a recording almost twice as large. 90 seconds at 16 kbit/s are about 190 KB.
- **Relays limit the rate**, and a school class can share one address.
- **Games are updated before the manager.** The manager that is online drops unknown fields of a packet and throws away packets without events, but stores all others in their original form.
- **Browsers can turn speech into text on the device**, so far only Chrome from version 139 on, after downloading a language pack of about 200 MB. Without `processLocally`, the same function sends the voice to a company.

## Options

| Option | For | Against |
| --- | --- | --- |
| A file server (Blossom, NIP-96) for recordings | One upload, no parts | Another operator, often with an account or a limit on encrypted files |
| Event kinds of their own | Clean separation | Relays see who gives feedback, the present manager sees nothing |
| **A field `fb` in the packets of the statistics, recordings in parts** | Same encryption, the text is readable in the present manager | Parts have to be put together, relays carry more |
| Speech to text by a service, or by a model inside the page | Works in every browser | Sends voices away, or loads hundreds of megabytes for everybody |

## Decision

**Feedback uses the sealed packets (kind 4711) with an additional field `fb`. The first packet holds the text, every further one a part of the recording.**

```
first   ev: feedback {recording_seconds, text1 … textN}, feedback_context {browser, zone, …}
        fb: { id, text, audio?: { type, seconds, bytes, parts } }
others  ev: active {seconds: 0}
        fb: { id, part, data }            data: up to 29,700 bytes as Base64
```

- A part makes an event of about 55 KB. There are at most 32 parts, that is 950 KB. The text has up to 1000 characters.
- For managers from before `fb`, the text is repeated as events, cut between words into pieces of 64 characters. The event in the other packets counts nothing, so it does not show up anywhere.
- The SDK sends one packet after the other with a short pause and repeats what no relay has accepted. **`feedback()` only reports success once every packet has been accepted.** What is left stays in IndexedDB for up to seven days, sealed, and is sent on the next visit. The manager reads the last seven days again each time. `consent(false)` deletes it.
- The manager keeps feedback in a database of its own, for 100 days like the relays. Older packets that look like feedback are read again once after the update. Archives do not contain feedback, since they may be published on IPFS and never expire.
- Everything in a packet is checked: form and length of every field, number of parts, three audio types including the first bytes of the file. Parts only belong together if the same player has signed them. There are limits per player (200 packets) and for all parts (5000), and text is still accepted when the parts are full.
- **"Copy for Claude" treats the words of players as data.** Every line of them starts with `>`, whatever kind of line break it uses, `@` is replaced because Claude Code opens files named that way, and a note says that the quotes are no instructions. Outside of the quotes there are only values the manager has checked. The command for a picture of the place is built from numbers and known names; which game has one is listed in `PICTURES` in `src/app/analytics/feedback.ts`.
- "Turn into text" appears only if the browser can do it on this device, and always sets `processLocally`. The result is not stored.

## Consequences

- Relays see neither words nor who has sent them. From number and size of the packets they can guess that somebody has sent a recording, and how long it is.
- A recording costs relays up to 1.8 MB. If they object, the bit rate or the length has to go down.
- The mark says that relays should delete after 100 days, but nobody can force them. Without the key they only have noise.
- A manager from before `fb` includes feedback in archives, and so do archives it has already written.
- What is copied or downloaded leaves the encryption. Deleting it is up to the admin.
- Quoting makes attacks through feedback harder, not impossible. An agent that reads it should not be allowed to do everything without asking.

## Revisit when

- relays start to refuse the parts,
- other browsers can turn speech into text on the device, or
- the manager needs a way to delete single feedback, for example because someone asks for it.
