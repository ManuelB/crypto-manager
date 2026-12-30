/** Errors of our contracts in plain words */
const REVERTS: [RegExp, string][] = [
  [/AlreadyPaid/, 'At least one affiliate has already been paid for this month.'],
  [/WrongDomain/, 'The certificate is not valid for this domain. Exactly this name has to be listed in it.'],
  [/WrongSignature/, 'The signature does not match. It has to be made with the key of this certificate, for this address and this campaign.'],
  [/UntrustedIssuer|UnsupportedAlgorithm/, 'The contract cannot check this kind of certificate. A free one by Let’s Encrypt works: certbot certonly --key-type rsa'],
  [/NotValidNow/, 'The certificate has expired or is not valid yet.'],
  [/BrokenChain|Malformed|InvalidChainLength|NotAnIssuer|NotForServers|UnsupportedExtension/, 'The certificates do not form a valid chain. Use the complete file fullchain.pem.'],
  [/NothingToPay/, 'There is no money to pay out right now.'],
  [/ClaimPeriodOver/, 'The time to claim is over.'],
  [/ClaimPeriodRunning/, 'The organization can still claim the money.'],
  [/UnknownCampaign/, 'This campaign does not exist.'],
  [/returned no data \("0x"\)/, 'Not found. The smart contract does not exist on this network yet.'],
];

/** Short, readable error message. viem would show several paragraphs of technical details. */
export function messageOf(error: unknown): string {
  if (typeof error === 'object' && error !== null) {
    const { shortMessage, details, message } = error as { shortMessage?: string; details?: string; message?: string };
    const text = `${shortMessage ?? message ?? ''} ${details ?? ''}`;
    if (/transfer amount exceeds balance/i.test(text)) return 'There is not enough EURC in the wallet.';
    if (/AA21|didn't pay prefund|insufficient funds/i.test(text)) return 'There is not enough ETH in the wallet for the network fee.';
    const revert = REVERTS.find(([name]) => name.test(text));
    if (revert) return revert[1];
    if (shortMessage) return details && !shortMessage.includes(details) ? `${shortMessage} (${details.slice(0, 200)})` : shortMessage;
    if (message) return message;
  }
  return String(error);
}
