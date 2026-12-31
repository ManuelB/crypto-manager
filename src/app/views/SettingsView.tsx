import { useEffect, useRef, useState, type ReactNode } from 'react';
import { readArchive } from '../data/archive';
import { checkApp, type AppConfig, type NetworkId, type Settings } from '../data/settings';
import { titleOf } from '../analytics/games';
import { monthOf, formatMonth, formatTime } from '../analytics/time';
import { missingDeployments } from '../chain/deployments';
import { networkOf, NETWORKS, toEuro } from '../chain/networks';
import { authorizeWithPasskey, authorizeWithWords, sendWithPasskey, walletState } from '../chain/wallet';
import { addPasskey, recoveryAccount } from '../identity/identity';
import { useApp } from '../state';
import { useAction, useLoad } from '../ui/hooks';
import { Card, CopyButton, Field, formatEuro, formatNumber, Notice, Page, Problem } from '../ui/basics';
import { MonthPicker, NoGames } from '../ui/parts';

export function SettingsView() {
  return (
    <Page title="Settings" lead="Everything here is stored encrypted on the relays and available on every device you sign in on.">
      <Sdk />
      <Games />
      <AffiliateRules />
      <Wallet />
      <Passkeys />
      <Relays />
      <Archives />
    </Page>
  );
}

function Sdk() {
  const { session, games } = useApp();
  const [chosen, setChosen] = useState('');
  const game = games.find((a) => a.id === chosen) ?? games[0];
  const app = game?.id ?? 'my-game';
  const board = game?.boards[0]?.id ?? 'default';
  const snippet = `<script src="tracker.js"></script>
<script>
  const tracker = CryptoManager.createTracker({
    app: '${app}',
    adminKey: '${session.npub}',
  });
  tracker.consent(true); // only after a grown-up has said yes
  tracker.track('game_start', { mode: 'easy' });
  tracker.score({ board: '${board}', points: 1200, seconds: 95, nickname: 'Mia' });
</script>`;
  return (
    <Card title="Add tracking" hint="This public key goes into the game. Games can use it to leave data for you, but nobody except you can read it.">
      <div className="copy-row"><code>{session.npub}</code><CopyButton text={session.npub} /></div>
      {games.length > 1 && (
        <Field label="Example for">
          <select value={app} onChange={(e) => setChosen(e.target.value)}>{games.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select>
        </Field>
      )}
      <pre>{snippet}</pre>
      <div className="row">
        <CopyButton text={snippet} label="Copy example" />
        <a href="./sdk/tracker.js" download>Download tracker.js</a>
        <a href={`./demo.html?key=${session.npub}&app=${app}&board=${board}`} target="_blank" rel="noreferrer">Open test game</a>
      </div>
    </Card>
  );
}

/** Form with a draft of its own. It is only saved at the press of a button, so not every keystroke goes to the relays. */
function Draft<T>({ value, onSave, children }: { value: T; onSave(draft: T): Promise<unknown>; children(draft: T, set: (draft: T) => void): ReactNode }) {
  const stored = JSON.stringify(value);
  const [draft, setDraft] = useState(value);
  const before = useRef(stored);
  useEffect(() => {
    // New data can change the value at any time. Whoever is typing keeps their draft.
    setDraft((d) => (JSON.stringify(d) === before.current ? JSON.parse(stored) : d));
    before.current = stored;
  }, [stored]);
  const save = useAction(() => onSave(draft));
  const changed = JSON.stringify(draft) !== stored;
  return (
    <form onSubmit={(e) => { e.preventDefault(); void save.run(); }}>
      {children(draft, setDraft)}
      <Problem text={save.error} />
      <div className="row">
        <button className="primary" disabled={!changed || save.busy}>{save.busy ? 'Saving …' : 'Save'}</button>
        {changed && <button type="button" onClick={() => setDraft(value)}>Discard</button>}
      </div>
    </form>
  );
}

function Games() {
  const { settings, games, updateSettings } = useApp();
  const { hiddenApps } = settings;
  const save = async (apps: AppConfig[]) => {
    const problem = apps.map(checkApp).find(Boolean);
    if (problem) throw new Error(problem);
    // Hidden games are not in the form. They keep their names and limits.
    await updateSettings({ apps: [...apps, ...settings.apps.filter((a) => hiddenApps.includes(a.id))] });
  };
  return (
    <Card title="Games" hint="Games and their leaderboards appear here by themselves as soon as data arrives. If you like, change names or set limits: results outside of them do not count. That keeps rough forgeries off the leaderboard, but not clever ones. The address is only needed for affiliate links.">
      {games.length === 0 ? <NoGames /> : (
        <Draft value={games} onSave={save}>
          {(apps, set) => apps.map((app, i) => {
            const change = (patch: Partial<AppConfig>) => set(apps.map((a, j) => (j === i ? { ...a, ...patch } : a)));
            return (
              <fieldset key={app.id}>
                <legend>{app.name || app.id}</legend>
                <div className="row">
                  <Field label="Name"><input value={app.name} onChange={(e) => change({ name: e.target.value })} /></Field>
                  <Field label="Address (optional)"><input type="url" value={app.url} placeholder="https://" onChange={(e) => change({ url: e.target.value })} /></Field>
                  <span className="hint">ID: <code>{app.id}</code></span>
                </div>
                {app.boards.map((board, k) => {
                  const edit = (patch: Partial<typeof board>) => change({ boards: app.boards.map((b, l) => (l === k ? { ...b, ...patch } : b)) });
                  return (
                    <div key={board.id} className="row">
                      <Field label="Leaderboard"><input value={board.name} onChange={(e) => edit({ name: e.target.value })} /></Field>
                      <Field label="Highest possible score"><input type="number" min="1" placeholder="no limit" value={board.maxPoints ?? ''} onChange={(e) => edit({ maxPoints: e.target.valueAsNumber || null })} /></Field>
                      <Field label="Shortest round in s"><input type="number" min="0" value={board.minSeconds} onChange={(e) => edit({ minSeconds: e.target.valueAsNumber || 0 })} /></Field>
                    </div>
                  );
                })}
                <button type="button" className="small" title="Its data no longer appears anywhere. You can undo this at any time."
                  onClick={() => updateSettings({ hiddenApps: [...hiddenApps, app.id] })}>Hide this game</button>
              </fieldset>
            );
          })}
        </Draft>
      )}
      {hiddenApps.map((id) => (
        <div key={id} className="copy-row">
          <span className="hint">Hidden: {settings.apps.find((a) => a.id === id)?.name ?? titleOf(id)}</span>
          <button type="button" className="small" onClick={() => updateSettings({ hiddenApps: hiddenApps.filter((h) => h !== id) })}>Show again</button>
        </div>
      ))}
    </Card>
  );
}

function AffiliateRules() {
  const { settings, updateSettings } = useApp();
  const save = async (affiliate: Settings['affiliate']) => {
    if (!Object.values(affiliate).every((n) => Number.isFinite(n) && n >= 0)) throw new Error('All values must be numbers of 0 or more.');
    await updateSettings({ affiliate });
  };
  return (
    <Card title="Commission">
      <Draft value={settings.affiliate} onSave={save}>
        {(rules, set) => (
          <div className="row">
            <Field label="Euros per counted visitor"><input type="number" min="0" step="0.01" value={rules.rate} onChange={(e) => set({ ...rules, rate: e.target.valueAsNumber || 0 })} /></Field>
            <Field label="Monthly limit in euros"><input type="number" min="0" step="1" value={rules.monthlyCap} onChange={(e) => set({ ...rules, monthlyCap: e.target.valueAsNumber || 0 })} /></Field>
            <Field label="Active for at least, in s"><input type="number" min="0" value={rules.minActiveSeconds} onChange={(e) => set({ ...rules, minActiveSeconds: e.target.valueAsNumber || 0 })} /></Field>
          </div>
        )}
      </Draft>
    </Card>
  );
}

function Wallet() {
  const { settings, session, updateSettings } = useApp();
  const network = networkOf(settings);
  const key = settings.wallet ? `${settings.network}/${settings.rpcUrl}/${session.passkeyId}` : null;
  const wallet = useLoad(key, () => walletState(settings, session.passkeyId));
  const missing = useLoad(key, () => missingDeployments(settings));
  const deploy = useAction(async () => {
    await sendWithPasskey(settings, session.passkeyId, await missingDeployments(settings));
    missing.reload();
    wallet.reload();
  });
  const { network: id, rpcUrl, bundlerUrl } = settings;

  return (
    <Card title="Wallet" hint="A smart wallet on Base. You confirm payments with the same passkey you sign in with.">
      {!settings.wallet && <Notice kind="warning">No wallet is known for this sign-in. Statistics and leaderboards work anyway.</Notice>}
      <Problem text={wallet.error} />
      {wallet.data && (
        <>
          <div className="copy-row"><code>{wallet.data.address}</code><CopyButton text={wallet.data.address} /></div>
          <div className="tiles">
            <div className="tile"><span>Balance in EURC</span><strong>{formatEuro(toEuro(wallet.data.euro))}</strong></div>
            <div className="tile"><span>ETH for fees</span><strong>{(Number(wallet.data.eth) / 1e18).toLocaleString('en-GB', { maximumFractionDigits: 6 })}</strong></div>
          </div>
          {wallet.data.eth === 0n && <Notice>Send some ETH on Base for fees (cents per payment) and EURC for prizes and commissions to this address.</Notice>}
          <div className="row">
            <button type="button" className="small" onClick={wallet.reload}>Refresh</button>
            <a href={`${network.explorer}/address/${wallet.data.address}`} target="_blank" rel="noreferrer">View in explorer</a>
          </div>
        </>
      )}
      {missing.data && missing.data.length > 0 && (
        <>
          <p>Not all smart contracts of the app exist on {network.name} yet. Each is created when you first need it, or now.</p>
          <Problem text={deploy.error} />
          <button type="button" disabled={deploy.busy || !wallet.data?.canSign} onClick={() => deploy.run()}>{deploy.busy ? 'Creating …' : 'Create smart contracts'}</button>
        </>
      )}
      <Draft value={{ network: id, rpcUrl, bundlerUrl }} onSave={(access) => updateSettings(access)}>
        {(draft, set) => (
          <>
            <Field label="Network">
              <select value={draft.network} onChange={(e) => set({ ...draft, network: e.target.value as NetworkId, rpcUrl: '', bundlerUrl: '' })}>
                {Object.entries(NETWORKS).map(([n, { name }]) => <option key={n} value={n}>{name}</option>)}
              </select>
            </Field>
            {!NETWORKS[draft.network].test && <Notice kind="warning">This is real money. Nobody independent has audited the contracts yet. Keep only as much in the wallet as you need right now.</Notice>}
            {!NETWORKS[draft.network].test && location.hostname.endsWith('.github.io') && <Notice kind="warning">Every page on {location.hostname} could ask for your passkey, not just this one. Move the app to a domain of its own before you use real money.</Notice>}
            <details>
              <summary>Custom endpoints</summary>
              <Field label="RPC address"><input type="url" placeholder={NETWORKS[draft.network].rpcUrl} value={draft.rpcUrl} onChange={(e) => set({ ...draft, rpcUrl: e.target.value })} /></Field>
              <Field label="Bundler address" hint="Passes payments on to Base. The public endpoints are limited and come without a guarantee; for regular use, get your own from Pimlico or Coinbase.">
                <input type="url" placeholder={NETWORKS[draft.network].bundlerUrl} value={draft.bundlerUrl} onChange={(e) => set({ ...draft, bundlerUrl: e.target.value })} />
              </Field>
            </details>
          </>
        )}
      </Draft>
    </Card>
  );
}

function Passkeys() {
  const { settings, session, adoptSettings, setSession } = useApp();
  const [words, setWords] = useState('');
  const passkeys = settings.wallet?.passkeys ?? [];
  const key = settings.wallet && session.passkeyId ? `${settings.network}/${settings.rpcUrl}/${passkeys.map((p) => p.id).join()}` : null;
  const status = useLoad(key, async () => Promise.all(passkeys.map(async (p) => (await walletState(settings, p.id)).canSign)));
  const currentIndex = passkeys.findIndex((p) => p.id === session.passkeyId);
  const currentCanSign = status.data?.[currentIndex] ?? false;

  const add = useAction(async () => {
    const next = await addPasskey(session, settings);
    adoptSettings(next.settings);
    setSession(next.session);
  });
  const authorize = useAction(async (id: string) => {
    if (currentCanSign && session.passkeyId) await authorizeWithPasskey(settings, session.passkeyId, id);
    else await authorizeWithWords(settings, id, recoveryAccount(words));
    setWords('');
    status.reload();
  });

  return (
    <Card title="Passkeys" hint="A second passkey on another device protects you if you lose the first one.">
      {passkeys.length > 0 && (
        <table>
          <thead><tr><th>Passkey</th><th>Payments on {networkOf(settings).name}</th></tr></thead>
          <tbody>
            {passkeys.map((p, i) => (
              <tr key={p.id}>
                <td>No. {i + 1} <code>{p.id.slice(0, 8)}</code>{p.id === session.passkeyId && ' (signed in)'}</td>
                <td>{!status.data ? '…' : status.data[i] ? '✓ authorized' : (
                  <button type="button" className="small" disabled={authorize.busy || (!currentCanSign && words.trim().split(/\s+/).length !== 12)} onClick={() => authorize.run(p.id)}>
                    {authorize.busy ? 'Authorizing …' : 'Authorize'}
                  </button>
                )}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {status.data && !currentCanSign && (
        <Field label="Recovery words to authorize" hint="The passkey you signed in with cannot pay on this network yet. The recovery words authorize it. The wallet needs a little ETH for that.">
          <textarea rows={2} value={words} onChange={(e) => setWords(e.target.value)} autoComplete="off" autoCapitalize="none" spellCheck={false} />
        </Field>
      )}
      <Problem text={add.error ?? authorize.error ?? status.error} />
      <button type="button" disabled={add.busy} onClick={() => add.run()}>{add.busy ? 'Creating …' : 'Add a passkey'}</button>
    </Card>
  );
}

function Relays() {
  const { settings, updateSettings, relayReports, sync, syncing } = useApp();
  const save = async (relays: string[]) => {
    const list = [...new Set(relays.map((r) => r.trim()).filter(Boolean))];
    if (list.length === 0) throw new Error('At least one relay is needed.');
    if (!list.every((r) => /^wss?:\/\/[^\s/]+/.test(r))) throw new Error('Relay addresses start with wss://');
    await updateSettings({ relays: list });
  };
  return (
    <Card title="Relays" hint="This is where games leave their data. While the manager is open, it arrives right away; otherwise it waits here. If one of them refuses, for example because of too many requests, a spare relay takes over. If you change the default, enter the same relays in the SDK.">
      <Draft value={settings.relays} onSave={save}>
        {(relays, set) => <Field label="One address per line"><textarea rows={4} className="mono" value={relays.join('\n')} onChange={(e) => set(e.target.value.split('\n'))} spellCheck={false} /></Field>}
      </Draft>
      {relayReports.length > 0 && (
        <table>
          <thead><tr><th>Relay</th><th className="num">Packets in the last sync</th><th>Status</th></tr></thead>
          <tbody>{relayReports.map((r) => <tr key={r.relay}><td className="mono">{r.relay}</td><td className="num">{formatNumber(r.count)}</td><td>{r.error ? `✕ ${r.error}` : '✓ reachable'}</td></tr>)}</tbody>
        </table>
      )}
      <button type="button" className="small" disabled={syncing} onClick={() => sync(true)}>Reload everything</button>
    </Card>
  );
}

function Archives() {
  const { settings, updateSettings, archive, store, reloadEntries } = useApp();
  const [month, setMonth] = useState(() => monthOf(Date.now() / 1000));
  const [imported, setImported] = useState<string | null>(null);
  const save = useAction(() => archive(month));
  const load = useAction(async (file: File) => {
    const events = await readArchive(file);
    const added = await store!.add(events);
    await reloadEntries();
    setImported(`${formatNumber(events.length)} packets read, ${formatNumber(added.length)} of them new.`);
  });
  return (
    <Card title="Archive" hint="Relays delete packets after about 100 days. An archive keeps them and proves what a payout was based on. The content stays encrypted.">
      <div className="row">
        <MonthPicker value={month} onChange={setMonth} />
        <button type="button" disabled={save.busy || !store} onClick={() => save.run()}>{save.busy ? 'Saving …' : 'Save month'}</button>
      </div>
      <Problem text={save.error} />
      {settings.archives.length > 0 && (
        <table>
          <thead><tr><th>Month</th><th className="num">Packets</th><th>CID</th><th>Stored</th><th>Saved</th></tr></thead>
          <tbody>
            {settings.archives.map((a) => (
              <tr key={a.cid}><td>{formatMonth(a.period)}</td><td className="num">{formatNumber(a.events)}</td><td><code title={a.cid}>{a.cid.slice(0, 14)}…</code> <CopyButton text={a.cid} /></td><td>{a.pinned ? 'IPFS' : 'file only'}</td><td>{formatTime(a.createdAt)}</td></tr>
            ))}
          </tbody>
        </table>
      )}
      <Field label="Import an archive"><input type="file" accept=".gz" disabled={!store} onChange={(e) => { const file = e.target.files?.[0]; if (file) void load.run(file); }} /></Field>
      {imported && <Notice>{imported}</Notice>}
      <Problem text={load.error} />
      <Draft value={settings.pinataJwt} onSave={(pinataJwt) => updateSettings({ pinataJwt: pinataJwt.trim() })}>
        {(jwt, set) => (
          <Field label="Pinata key (JWT), optional" hint="Stores archives in IPFS. At Pinata, create a key that may only write files.">
            <input type="password" autoComplete="off" value={jwt} onChange={(e) => set(e.target.value)} />
          </Field>
        )}
      </Draft>
    </Card>
  );
}
