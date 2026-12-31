import { useMemo, useState } from 'react';
import { affiliates, leaderboard } from '../analytics/reports';
import { formatMonth, formatTime, monthOf, monthRange, shiftMonth } from '../analytics/time';
import {
  createContestCalls, listContests, REFUND_DELAY_S, refundContestCall, settleContestCall, type Contest, type ContestRules,
} from '../chain/contracts';
import { missingDeployments } from '../chain/deployments';
import { sendWithPasskey, walletAddress } from '../chain/wallet';
import { networkOf } from '../chain/networks';
import { useApp, useFreshData } from '../state';
import type { Address as WalletAddress } from 'viem';
import { useLoad } from '../ui/hooks';
import { addressProblem, Card, Empty, Field, formatEuro, formatNumber, Notice, Page, Problem, shortAddress } from '../ui/basics';
import { Address, AppPicker, MonthPicker, NoGames, PayDialog } from '../ui/parts';

const now = () => Date.now() / 1000;
const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);

export function Contests() {
  const { settings, session } = useApp();
  const [creating, setCreating] = useState(false);
  const [settling, setSettling] = useState<Contest | null>(null);
  const [refunding, setRefunding] = useState<Contest | null>(null);
  const contests = useLoad(settings.wallet ? `${settings.network}/${settings.wallet.firstPublicKey}` : null,
    async () => listContests(settings, await walletAddress(settings)));

  return (
    <Page title="Contests" lead="From the start, the prize money is locked in the smart contract for everyone to see. After the end you confirm the winners and the contract pays them."
      actions={<button type="button" className="primary" onClick={() => setCreating(true)}>New contest</button>}>
      <Problem text={contests.error} />
      {contests.loading && !contests.data && <Empty>Loading contests from the chain …</Empty>}
      {contests.data?.length === 0 && <Card><Empty>No contests yet.</Empty></Card>}
      {contests.data?.map((c) => <ContestCard key={String(c.id)} contest={c} onSettle={() => setSettling(c)} onRefund={() => setRefunding(c)} />)}
      {creating && <CreateDialog onClose={(done) => { setCreating(false); if (done) contests.reload(); }} />}
      {settling && <SettleDialog contest={settling} onClose={(done) => { setSettling(null); if (done) contests.reload(); }} />}
      {refunding && (
        <PayDialog title="Take back the prize money" confirm="Confirm with passkey" onClose={(done) => { setRefunding(null); if (done) contests.reload(); }}
          onConfirm={() => sendWithPasskey(settings, session.passkeyId, [refundContestCall(refunding.id)])}>
          <p>{formatEuro(sum(refunding.prizes))} will go back to your wallet. “{refunding.rules.title}” ends without a winner.</p>
        </PayDialog>
      )}
    </Page>
  );
}

function ContestCard({ contest: c, onSettle, onRefund }: { contest: Contest; onSettle(): void; onRefund(): void }) {
  const { games } = useApp();
  const over = c.end <= now();
  const status = c.status === 'settled' ? '✓ paid out' : c.status === 'refunded' ? 'ended without a winner' : over ? 'waiting for you to confirm the winners' : `runs until ${formatTime(c.end - 60)}`;
  return (
    <Card title={c.rules.title}>
      <p className="hint">{describe(c.rules, games)} · {formatMonth(c.rules.period)} · <b>{status}</b></p>
      <ol className="prizes">
        {c.prizes.map((p, i) => <li key={i}>{formatEuro(p)}{c.winners[i] && <> to <Address value={c.winners[i]} /></>}</li>)}
      </ol>
      {c.evidence && <p className="hint">Archive: <code>{c.evidence}</code></p>}
      {c.status === 'open' && over && (
        <div className="row">
          <button type="button" className="primary" onClick={onSettle}>Confirm winners and pay</button>
          {c.end + REFUND_DELAY_S <= now() && <button type="button" onClick={onRefund}>Take back the prize money</button>}
        </div>
      )}
      {c.status === 'open' && !over && <Standings contest={c} />}
    </Card>
  );
}

function describe(rules: ContestRules, apps: { id: string; name: string; boards: { id: string; name: string }[] }[]): string {
  const app = apps.find((a) => a.id === rules.app);
  if (rules.kind === 'traffic') return `Most referred visitors for ${app?.name ?? 'all games'}`;
  return `Most points in ${app?.name ?? rules.app}, ${app?.boards.find((b) => b.id === rules.board)?.name ?? rules.board}`;
}

interface Candidate {
  key: string;
  name: string;
  result: string;
  wallet: string;
}

function useCandidates({ rules }: Contest): Candidate[] {
  const { entries, settings, games, nameOf } = useApp();
  return useMemo(() => {
    const range = monthRange(rules.period);
    if (rules.kind === 'traffic') {
      return affiliates(entries, range, settings.affiliate, rules.app).filter((a) => a.qualified > 0)
        .map((a) => ({ key: a.affiliate, name: shortAddress(a.affiliate), result: `${formatNumber(a.qualified)} visitors`, wallet: a.affiliate }));
    }
    const board = games.find((a) => a.id === rules.app)?.boards.find((b) => b.id === rules.board);
    if (!rules.app || !board) return [];
    return leaderboard(entries, range, rules.app, board, nameOf).standings
      .map((s) => ({ key: s.player, name: s.nickname, result: `${formatNumber(s.points)} points`, wallet: s.wallet ?? '' }));
  }, [entries, settings.affiliate, games, rules, nameOf]);
}

function Standings({ contest }: { contest: Contest }) {
  const leaders = useCandidates(contest).slice(0, contest.prizes.length);
  if (leaders.length === 0) return <Empty>No participants yet.</Empty>;
  return <p>Current standings: {leaders.map((l, i) => `${i + 1}. ${l.name} (${l.result})`).join(', ')}</p>;
}

function SettleDialog({ contest, onClose }: { contest: Contest; onClose(done: boolean): void }) {
  const { settings, session, archive } = useApp();
  const candidates = useCandidates(contest);
  const blocked = useFreshData();
  const [excluded, setExcluded] = useState<ReadonlySet<string>>(new Set());
  const [wallets, setWallets] = useState<Record<string, string>>({});
  const winners = candidates.filter((c) => !excluded.has(c.key)).slice(0, contest.prizes.length).map((c) => ({ ...c, wallet: (wallets[c.key] ?? c.wallet).trim() }));
  const unused = sum(contest.prizes.slice(winners.length));

  async function settle() {
    const addresses = winners.map((w) => w.wallet);
    if (addresses.length === 0) throw new Error('There is no winner.');
    const wrong = winners.find((w) => addressProblem(w.wallet));
    if (wrong) throw new Error(wrong.wallet ? `${wrong.name}: ${addressProblem(wrong.wallet)}` : `${wrong.name} has not given a Base address.`);
    const evidence = await archive(contest.rules.period);
    await sendWithPasskey(settings, session.passkeyId, [settleContestCall(contest.id, addresses as WalletAddress[], evidence)]);
  }

  return (
    <PayDialog title={contest.rules.title} confirm="Pay out with passkey" blocked={blocked} onConfirm={settle} onClose={onClose}>
      <Notice kind="warning">Points and visits come from other people’s browsers and can be forged. Look at the results before you pay.</Notice>
      {winners.length === 0 ? !blocked && <Empty>Nobody took part. You can take back the prize money 30 days after the end.</Empty> : (
        <table>
          <thead><tr><th className="num">Place</th><th>Winner</th><th>Base address</th><th className="num">Prize</th><th /></tr></thead>
          <tbody>
            {winners.map((w, i) => (
              <tr key={w.key}>
                <td className="num">{i + 1}</td><td>{w.name}<br /><small>{w.result}</small></td>
                <td><input aria-label={`Base address of ${w.name}`} aria-invalid={addressProblem(w.wallet) !== null} className="mono address" placeholder="missing: 0x…" spellCheck={false} value={wallets[w.key] ?? w.wallet}
                  onChange={(e) => setWallets({ ...wallets, [w.key]: e.target.value })} /></td>
                <td className="num">{formatEuro(contest.prizes[i]!)}</td>
                <td><button type="button" className="small" onClick={() => setExcluded(new Set([...excluded, w.key]))}>Exclude</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {excluded.size > 0 && <p className="hint">{excluded.size} excluded. <button type="button" className="link inline" onClick={() => setExcluded(new Set())}>Undo</button></p>}
      {winners.length > 0 && unused > 0 && <p className="hint">The remaining {formatEuro(unused)} will go back to your wallet.</p>}
    </PayDialog>
  );
}

function CreateDialog({ onClose }: { onClose(done: boolean): void }) {
  const { settings, session, games } = useApp();
  const next = shiftMonth(monthOf(now()), 1);
  const [kind, setKind] = useState<ContestRules['kind']>('score');
  const [appId, setApp] = useState(games[0]?.id ?? '');
  const [boardId, setBoard] = useState('');
  const [period, setPeriod] = useState(next);
  const [prizes, setPrizes] = useState(['10']);
  const app = games.find((a) => a.id === appId);
  const board = app?.boards.find((b) => b.id === boardId) ?? app?.boards[0];
  const amounts = prizes.map((p) => Number(p.replace(',', '.')));
  const valid = amounts.every((a) => a >= 0.01 && Number.isFinite(a));

  function choose(k: ContestRules['kind']) {
    setKind(k);
    setPrizes([k === 'traffic' ? '100' : '10']);
    setApp(k === 'traffic' ? '' : games[0]?.id ?? '');
  }

  async function create() {
    if (!valid) throw new Error('Every prize must be at least €0.01.');
    if (kind === 'score' && !(app && board)) throw new Error('Choose a game and a board.');
    const title = kind === 'traffic' ? `Most traffic ${formatMonth(period)}` : `${app!.name} ${formatMonth(period)}`;
    const rules: ContestRules = { v: 1, kind, title, period, ...(appId ? { app: appId } : {}), ...(kind === 'score' ? { board: board!.id } : {}) };
    const { from, to } = monthRange(period);
    await sendWithPasskey(settings, session.passkeyId, [...await missingDeployments(settings, ['contests']), ...createContestCalls(settings, rules, from, to, amounts)]);
  }

  return (
    <PayDialog title="New contest" confirm={`Lock ${valid ? formatEuro(sum(amounts)) : 'prize money'}`} onConfirm={create} onClose={onClose}>
      <Field label="Who wins?">
        <select value={kind} onChange={(e) => choose(e.target.value as ContestRules['kind'])}>
          <option value="score">Whoever has the most points</option>
          <option value="traffic">Whoever sends the most visitors</option>
        </select>
      </Field>
      {games.length === 0 && kind === 'score' && <NoGames />}
      <div className="row">
        <AppPicker value={appId} onChange={setApp} {...(kind === 'traffic' ? { all: 'All games' } : {})} />
        {kind === 'score' && (
          <Field label="Board">
            <select value={board?.id ?? ''} onChange={(e) => setBoard(e.target.value)}>{app?.boards.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}</select>
          </Field>
        )}
        <MonthPicker value={period} onChange={setPeriod} upcoming />
      </div>
      <fieldset>
        <legend>Prizes in euros, paid in EURC</legend>
        {prizes.map((p, i) => (
          <div key={i} className="copy-row">
            <span>Place {i + 1}</span>
            <input aria-label={`Prize for place ${i + 1}`} inputMode="decimal" value={p} onChange={(e) => setPrizes(prizes.map((q, j) => (j === i ? e.target.value : q)))} />
            {prizes.length > 1 && <button type="button" className="small" onClick={() => setPrizes(prizes.filter((_, j) => j !== i))}>Remove</button>}
          </div>
        ))}
        {prizes.length < 50 && <button type="button" className="small" onClick={() => setPrizes([...prizes, prizes.at(-1) ?? '10'])}>Add a place</button>}
      </fieldset>
      <p>The prize money now moves from your wallet to the contract. If there is no winner, you can get it back 30 days after the end at the earliest. Rules and prizes become public and cannot be changed.</p>
      {networkOf(settings).test && <p className="hint">On the test network this does not cost real money.</p>}
    </PayDialog>
  );
}
