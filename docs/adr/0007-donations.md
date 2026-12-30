# 0007: Donations claimed with a TLS certificate

- Status: accepted
- Date: 2026-12-30

## Context

It should be possible to collect donations for an organization that has not been asked first and has no wallet. The organization proves who it is with the private key of the TLS certificate of its website. If it does not claim the money within 90 days, the money goes to a defined address, normally the one of the collector.

The certificate is a good proof: public certificate authorities issue it only to those who control the domain. But certificates are short-lived. They may be valid for at most 200 days, 100 days from March 2027 and 47 days from March 2029 ([CA/Browser Forum](https://cabforum.org/2025/04/11/ballot-sc081v3-introduce-schedule-of-reducing-validity-and-data-reuse-periods/)). Certbot creates a new key at every renewal by default ([manual](https://manpages.debian.org/unstable/certbot/letsencrypt.1.en.html)). Whatever key a website has today, it will probably have another one 90 days later.

## Options

| Option | Assessment |
| --- | --- |
| Store the public key of today's certificate in the contract | Simple, but the key has usually been replaced before the money is claimed |
| The collector enters new keys later | The collector would decide who gets the money, although they profit if nobody claims it |
| An oracle or zkTLS service confirms the website | One more party that has to be trusted and paid |
| **The contract checks the certificate chain itself** | Trust rests on the certificate authorities alone, as in every browser. More code in the contract |

I looked at the certificates of six German organizations on 30 December 2026. wikimedia.de and wwf.de (Let's Encrypt) and caritas.de (DigiCert) use RSA with SHA-256 throughout. unicef.de has a chain with SHA-384, drk.de has a P-384 key, and aerzte-ohne-grenzen.de has a certificate from Google with an ECDSA issuer.

## Decision

**A campaign stores only the domain. Whoever presents a valid certificate for it and signs with its key gets the money.**

- Three root keys are fixed in the contract: ISRG Root X1 and ISRG Root YR (Let's Encrypt) and DigiCert Global Root G2. Nobody can change the list.
- The contract checks every signature up to one of these roots, validity dates, that every issuer may issue certificates, the purpose "TLS server", and that the domain is listed literally in the certificate. It rejects critical extensions it does not know.
- Supported are issuers with RSA and SHA-256, and website keys with RSA or P-256. An organization with another certificate gets a suitable one from Let's Encrypt in a few minutes and for free: `certbot certonly --key-type rsa`.
- The signature covers a readable text with domain, campaign, recipient, contract and network. Anyone can submit it, but the money only ever goes to the address in the text.
- The private key stays on the organization's server. It signs there with `openssl`; the web page only receives the signature and the public certificates.
- Checking a real chain by Let's Encrypt costs about 800,000 gas, a fraction of a cent at the fees of December 2026.
- Every campaign has its own address. Donors simply send EURC to it, from any wallet or exchange, without connecting anything.
- Until the end of the collection and for **90 days after it** the organization can claim, as often as it likes. After that, only the transfer to the defined address is possible. Anyone can trigger it; contracts cannot act on their own.

## Consequences

- Neither donors nor the organization have to trust the collector with the money. The collector cannot get it early.
- Whoever controls the domain gets the money. If a website is hijacked, the donations are too.
- Revoked certificates are not recognized, because a contract cannot ask the certificate authority. The short validity limits this.
- Wildcards do not count: a certificate for `*.example.org` does not contain `example.org` unless it is listed as well.
- Donations that arrive late in the 90 days leave the organization little time. The donation page stops showing the address at the end of the collection.
- Reading certificates in a contract is demanding code, and **nobody independent has audited it**. An error there could give away the donations.
- The collector profits when the organization does not react. The donation page must state this, and it does: it names the deadline and the address the money goes to otherwise.
- Collecting in someone else's name can require their consent or a permit, and there are no donation receipts. This has to be clarified before the first real campaign.

## Revisit when

- one of the three roots is replaced or loses trust: then a new contract is needed, running campaigns keep the old list, or
- many organizations have certificates that are not supported.
