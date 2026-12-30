import { useEffect, useState } from 'react';
import { encode } from 'uqr';
import { createWalletClient, custom, type Address, type EIP1193Provider } from 'viem';
import { formatTime } from '../app/analytics/time';
import { claimCommand, parseClaimOutput, type Claim, type ClaimFile } from '../app/chain/claim';
import { checkClaim, claimRequest, claimText, loadCampaign, type Campaign } from '../app/chain/donations';
import { networkOf, publicClient } from '../app/chain/networks';
import type { Access } from '../app/data/settings';
import { download } from '../app/download';
import { addressProblem, Card, CopyButton, Empty, Field, formatEuro, Notice, Problem } from '../app/ui/basics';
import { useAction, useLoad } from '../app/ui/hooks';

const query = new URLSearchParams(location.search);
const id = /^\d{1,18}$/.test(query.get('id') ?? '') ? BigInt(query.get('id')!) : null;
const access: Access = { network: query.get('network') === 'baseSepolia' ? 'baseSepolia' : 'base', rpcUrl: import.meta.env.VITE_RPC_URL ?? '', bundlerUrl: '' };
const network = networkOf(access);
const now = () => Date.now() / 1000;

const Account = ({ value }: { value: Address }) => <a className="mono" href={`${network.explorer}/address/${value}`} target="_blank" rel="noreferrer">{value}</a>;

export function DonationPage() {
  const loaded = useLoad(id === null ? null : String(id), () => loadCampaign(access, id!));
  const c = loaded.data;
  useEffect(() => { if (c) document.title = `${c.title} · Donation`; }, [c]);
  if (id === null) return <main className="public"><Problem text="This link is incomplete. The number of the campaign is missing." /></main>;
  if (!c) return <main className="public">{loaded.error ? <Problem text={loaded.error} /> : <Empty>Loading …</Empty>}</main>;

  const collecting = now() < c.end;
  const claimable = now() < c.claimUntil;
  return (
    <main className="public">
      <h1>{c.title}</h1>
      <p className="lead">Donations for <b>{c.domain}</b></p>
      {network.test && <Notice kind="warning">This campaign runs on a test network. The money is not real.</Notice>}
      <div className="tiles">
        <div className="tile"><span>Collected</span><strong>{formatEuro(c.balance + c.claimed + c.released)}</strong></div>
        <div className="tile"><span>Claimed by {c.domain}</span><strong>{formatEuro(c.claimed)}</strong></div>
      </div>
      <Card title="What happens with the money">
        <p>This page is not run by {c.domain}. <Account value={c.organizer} /> collects the money, and a smart contract holds it.</p>
        {claimable
          ? <p>{c.domain} can claim it until <b>{formatTime(c.claimUntil)}</b> with the key of its TLS certificate. Nobody else can get it before then. <b>What has not been claimed by then goes to</b> <Account value={c.fallbackRecipient} />.</p>
          : <p>The time to claim ended on {formatTime(c.claimUntil)}. What {c.domain} has not claimed goes to <Account value={c.fallbackRecipient} />.</p>}
      </Card>
      {collecting ? <Donate campaign={c} onReload={loaded.reload} /> : <Card title="Donate"><Empty>The collection ended on {formatTime(c.end - 60)}. Please do not send any more money.</Empty></Card>}
      {claimable && <ClaimForm campaign={c} onDone={loaded.reload} />}
    </main>
  );
}

function Donate({ campaign, onReload }: { campaign: Campaign; onReload(): void }) {
  return (
    <Card title="Donate" hint={`Send EURC on the network ${network.chain.name} to this address, from any wallet or exchange. The collection ends on ${formatTime(campaign.end - 60)}.`}>
      <QrCode text={campaign.box} />
      <div className="copy-row"><code>{campaign.box}</code><CopyButton text={campaign.box} /></div>
      <Notice kind="warning">Only send EURC, and only on {network.chain.name}. Other coins or networks can be lost. Donations cannot be taken back, and there is no donation receipt.</Notice>
      <button type="button" className="small" onClick={onReload}>Refresh amounts</button>
    </Card>
  );
}

function QrCode({ text }: { text: string }) {
  const { data, size } = encode(text, { border: 2 });
  const path = data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ''))).join('');
  return <svg className="qr" viewBox={`0 0 ${size} ${size}`} role="img" aria-label="Address as a QR code"><rect width={size} height={size} fill="#fff" /><path d={path} fill="#000" /></svg>;
}

function ClaimForm({ campaign, onDone }: { campaign: Campaign; onDone(): void }) {
  const [recipient, setRecipient] = useState('');
  const [output, setOutput] = useState('');
  const [checked, setChecked] = useState<{ claim: Claim; amount: number } | null>(null);
  const [paid, setPaid] = useState<number | null>(null);
  const to = recipient.trim();
  const problem = addressProblem(to);
  const text = useLoad(problem ? null : to, () => claimText(access, campaign.id, to as Address));
  const provider = (window as { ethereum?: EIP1193Provider }).ethereum;

  const check = useAction(async () => {
    const claim: Claim = { recipient: to as Address, ...parseClaimOutput(output) };
    setChecked({ claim, amount: await checkClaim(access, campaign.id, claim) });
  });
  const send = useAction(async ({ claim, amount }: { claim: Claim; amount: number }) => {
    const wallet = createWalletClient({ chain: network.chain, transport: custom(provider!) });
    const [account] = await wallet.requestAddresses();
    await wallet.switchChain({ id: network.chain.id });
    const hash = await wallet.writeContract({ ...claimRequest(access, campaign.id, claim), account: account! });
    const { status } = await publicClient(access).waitForTransactionReceipt({ hash });
    if (status !== 'success') throw new Error('The chain rejected the claim. Nothing was paid.');
    setPaid(amount);
    onDone();
  });
  const save = ({ claim }: { claim: Claim }) => {
    const file: ClaimFile = { v: 1, network: access.network, campaign: String(campaign.id), ...claim };
    download(new Blob([JSON.stringify(file)], { type: 'application/json' }), `claim-${campaign.domain}-${campaign.id}.json`);
  };
  const edit = (change: () => void) => {
    change();
    setChecked(null);
  };

  if (paid !== null) return <Card title="Claim the donations"><p>✓ {formatEuro(paid)} have been sent to <Account value={to as Address} />.</p></Card>;
  return (
    <details className="card">
      <summary>You run {campaign.domain}? Claim the donations</summary>
      <Field label="1. Your Base address" hint="Where the money should go. An exchange that accepts EURC on Base can give you one.">
        <input className="mono address" value={recipient} onChange={(e) => edit(() => setRecipient(e.target.value))} placeholder="0x…" spellCheck={false} />
      </Field>
      {to && problem && <p className="hint">{problem}</p>}
      <Problem text={text.error} />
      {!problem && text.data && (
        <>
          <p>2. Run this on your web server. It signs the text with the private key of your certificate. <b>The key itself never leaves your server.</b> Adjust the path if your certificate is stored elsewhere.</p>
          <pre>{claimCommand(text.data, campaign.domain)}</pre>
          <CopyButton text={claimCommand(text.data, campaign.domain)} label="Copy command" />
          <p className="hint">Your certificate has to list exactly the name {campaign.domain}. Certificates with RSA by Let’s Encrypt and DigiCert work. If you have another one, or if a service provider holds your key, get an additional free one: <code>certbot certonly --key-type rsa</code></p>
          <Field label="3. Paste the complete output"><textarea className="mono" rows={6} value={output} onChange={(e) => edit(() => setOutput(e.target.value))} spellCheck={false} autoComplete="off" /></Field>
          <Problem text={check.error} />
          {!checked && <button type="button" className="primary" disabled={!output.trim() || check.busy} onClick={() => check.run()}>{check.busy ? 'Checking …' : 'Check'}</button>}
          {checked && (
            <>
              <Notice>The certificate and the signature are valid. You can claim {formatEuro(checked.amount)}.</Notice>
              <p>4. Submit the claim. Anyone can do this, because the money only ever goes to the address you have signed.</p>
              <Problem text={send.error} />
              <div className="row">
                {provider && <button type="button" className="primary" disabled={send.busy} onClick={() => send.run(checked)}>{send.busy ? 'Working …' : 'Submit with my wallet'}</button>}
                <button type="button" onClick={() => save(checked)}>Save claim file</button>
              </div>
              <p className="hint">{provider ? 'Your wallet pays a network fee of a few cents.' : 'No wallet was found in this browser.'} You can also send the claim file to the collector, who can submit it for you.</p>
            </>
          )}
        </>
      )}
    </details>
  );
}
