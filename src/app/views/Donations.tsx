import { useState } from 'react';
import { isAddressEqual } from 'viem';
import { dayOf, formatTime, startOf } from '../analytics/time';
import { parseClaimFile, type Claim } from '../chain/claim';
import { missingDeployments } from '../chain/deployments';
import {
  checkClaim, claimCall, CLAIM_DAYS, createCampaignCall, listCampaigns, MAX_DURATION_DAYS, parseDomain, releaseCall, type Campaign,
} from '../chain/donations';
import { sendWithPasskey, walletAddress } from '../chain/wallet';
import { useApp } from '../state';
import { addressProblem, Card, CopyButton, Empty, Field, formatEuro, Notice, Page, Problem } from '../ui/basics';
import { useAction, useLoad } from '../ui/hooks';
import { Address, PayDialog } from '../ui/parts';

const DAY_S = 86_400;
const now = () => Date.now() / 1000;

export function Donations() {
  const { settings, session } = useApp();
  const [creating, setCreating] = useState(false);
  const [releasing, setReleasing] = useState<Campaign | null>(null);
  const [claiming, setClaiming] = useState<{ campaign: Campaign; claim: Claim; amount: number } | null>(null);
  const loaded = useLoad(settings.wallet ? `${settings.network}/${settings.rpcUrl}/${settings.wallet.firstPublicKey}` : null, async () => {
    const wallet = await walletAddress(settings);
    return { wallet, campaigns: await listCampaigns(settings, wallet) };
  });
  const close = (reset: () => void) => (done: boolean) => {
    reset();
    if (done) loaded.reload();
  };

  return (
    <Page title="Donations" lead={`Collect money for an organization that you only know by its website. It claims the donations with the private key of its TLS certificate. What it has not claimed ${CLAIM_DAYS} days after the end goes to an address you choose now.`}
      actions={<button type="button" className="primary" disabled={!loaded.data} onClick={() => setCreating(true)}>New campaign</button>}>
      <Problem text={loaded.error} />
      {loaded.loading && !loaded.data && <Empty>Loading campaigns from the chain …</Empty>}
      {loaded.data?.campaigns.length === 0 && <Card><Empty>No campaigns yet.</Empty></Card>}
      {loaded.data?.campaigns.map((c) => (
        <CampaignCard key={String(c.id)} campaign={c} wallet={loaded.data!.wallet} onRelease={() => setReleasing(c)} onClaim={(claim, amount) => setClaiming({ campaign: c, claim, amount })} />
      ))}
      {creating && loaded.data && <CreateDialog wallet={loaded.data.wallet} onClose={close(() => setCreating(false))} />}
      {releasing && (
        <PayDialog title="Pay out unclaimed donations" confirm="Confirm with passkey" onClose={close(() => setReleasing(null))}
          onConfirm={() => sendWithPasskey(settings, session.passkeyId, [releaseCall(settings, releasing.id)])}>
          <p>{releasing.domain} has not claimed {formatEuro(releasing.balance)}. The money goes to the address you chose at the start:</p>
          <p className="mono">{releasing.fallbackRecipient}</p>
        </PayDialog>
      )}
      {claiming && (
        <PayDialog title={`Claim by ${claiming.campaign.domain}`} confirm="Submit with passkey" onClose={close(() => setClaiming(null))}
          onConfirm={() => sendWithPasskey(settings, session.passkeyId, [claimCall(settings, claiming.campaign.id, claiming.claim)])}>
          <p>✓ The contract has checked the certificate and the signature. {formatEuro(claiming.amount)} go to the address the organization has signed:</p>
          <p className="mono">{claiming.claim.recipient}</p>
          <p className="hint">You only pay the network fee.</p>
        </PayDialog>
      )}
    </Page>
  );
}

function CampaignCard({ campaign: c, wallet, onRelease, onClaim }: { campaign: Campaign; wallet: `0x${string}`; onRelease(): void; onClaim(claim: Claim, amount: number): void }) {
  const { settings } = useApp();
  const link = new URL('./donate.html', location.href);
  link.search = String(new URLSearchParams({ id: String(c.id), ...(settings.network === 'base' ? {} : { network: settings.network }) }));
  const over = c.claimUntil <= now();
  const status = over ? 'time to claim is over' : c.end <= now() ? `collection ended, can be claimed until ${formatTime(c.claimUntil)}` : `collecting until ${formatTime(c.end - 60)}`;
  const open = useAction(async (file: File) => {
    const claim = parseClaimFile(await file.text());
    if (claim.campaign !== String(c.id) || claim.network !== settings.network) throw new Error('This claim file belongs to another campaign.');
    onClaim(claim, await checkClaim(settings, c.id, claim));
  });
  return (
    <Card title={c.title}>
      <p className="hint">For {c.domain} · <b>{status}</b></p>
      <div className="tiles">
        <div className="tile"><span>Waiting to be claimed</span><strong>{formatEuro(c.balance)}</strong></div>
        <div className="tile"><span>Claimed by {c.domain}</span><strong>{formatEuro(c.claimed)}</strong></div>
        <div className="tile"><span>Paid to the fallback address</span><strong>{formatEuro(c.released)}</strong></div>
      </div>
      <p>Fallback address: <Address value={c.fallbackRecipient} />{isAddressEqual(c.fallbackRecipient, wallet) && ' (your wallet)'}</p>
      {!over && (
        <>
          <div className="copy-row"><span>Donation page</span><code>{link.href}</code><CopyButton text={link.href} /></div>
          <Field label="Submit a claim file" hint={`${c.domain} can create this file on the donation page if it has no wallet to pay the network fee.`}>
            <input type="file" accept=".json" disabled={open.busy} onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void open.run(file); }} />
          </Field>
          <Problem text={open.error} />
        </>
      )}
      {over && c.balance > 0 && <button type="button" className="primary" onClick={onRelease}>Pay {formatEuro(c.balance)} to the fallback address</button>}
    </Card>
  );
}

function CreateDialog({ wallet, onClose }: { wallet: `0x${string}`; onClose(done: boolean): void }) {
  const { settings, session } = useApp();
  const inDays = (days: number) => dayOf(now() + days * DAY_S);
  const [domain, setDomain] = useState('');
  const [title, setTitle] = useState('');
  const [lastDay, setLastDay] = useState(inDays(30));
  const [recipient, setRecipient] = useState<string>(wallet);
  const parsed = parseDomain(domain);
  const end = lastDay ? startOf(dayOf(startOf(lastDay) + 1.5 * DAY_S)) : 0;

  async function create() {
    if (!parsed) throw new Error('Enter the domain of the organization, for example example.org.');
    if (!title.trim()) throw new Error('Enter what the money is for.');
    if (end <= now() || end > now() + (MAX_DURATION_DAYS + 1) * DAY_S) throw new Error('The last day has to be within the next year.');
    const problem = addressProblem(recipient.trim());
    if (problem) throw new Error(problem);
    await sendWithPasskey(settings, session.passkeyId, [
      ...await missingDeployments(settings, ['donations']), createCampaignCall(parsed, title.trim(), recipient.trim() as `0x${string}`, end),
    ]);
  }

  return (
    <PayDialog title="New campaign" confirm="Create with passkey" onConfirm={create} onClose={onClose}>
      <Field label="Domain of the organization" hint="Without www. Whoever has a valid TLS certificate for exactly this name can claim the money.">
        <input value={domain} onChange={(e) => setDomain(e.target.value)} placeholder="example.org" autoCapitalize="none" spellCheck={false} />
      </Field>
      {parsed && parsed !== domain.trim() && <p className="hint">Will be stored as <b>{parsed}</b>.</p>}
      <Field label="What is the money for?"><input value={title} maxLength={100} onChange={(e) => setTitle(e.target.value)} placeholder="Donations for …" /></Field>
      <Field label="Last day of the collection"><input type="date" value={lastDay} min={inDays(0)} max={inDays(MAX_DURATION_DAYS)} onChange={(e) => setLastDay(e.target.value)} /></Field>
      <Field label="Fallback address"><input className="mono address" value={recipient} onChange={(e) => setRecipient(e.target.value)} spellCheck={false} /></Field>
      {end > 0 && <p>What {parsed ?? 'the organization'} has not claimed by {formatTime(end + CLAIM_DAYS * DAY_S)} goes to the fallback address. All of this becomes public and cannot be changed.</p>}
      <Notice>Donors see this rule on the donation page. Ask the organization before you collect in its name, and tell it how to claim.</Notice>
    </PayDialog>
  );
}
