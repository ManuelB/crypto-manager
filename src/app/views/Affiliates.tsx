import { useMemo, useState } from 'react';
import { affiliates } from '../analytics/reports';
import { formatMonth, monthOf, monthRange } from '../analytics/time';
import { paidAmounts, payAffiliatesCalls, type Payment } from '../chain/contracts';
import { missingDeployments } from '../chain/deployments';
import { sendWithPasskey, walletAddress } from '../chain/wallet';
import { useApp, useFreshData } from '../state';
import { Chart } from '../ui/Chart';
import { useLoad } from '../ui/hooks';
import { addressProblem, Card, CopyButton, Empty, Field, formatEuro, formatNumber, Notice, Page, Problem, shortAddress } from '../ui/basics';
import { Address, MonthPicker, NoGames, PayDialog } from '../ui/parts';
import { ranking } from '../ui/specs';

const MAX_BATCH = 100;
const MAX_BARS = 10;

export function Affiliates() {
  const { entries, settings } = useApp();
  const current = monthOf(Date.now() / 1000);
  const [month, setMonth] = useState(current);
  const [paying, setPaying] = useState(false);
  const results = useMemo(() => affiliates(entries, monthRange(month), settings.affiliate), [entries, month, settings.affiliate]);

  const addresses = results.map((r) => r.affiliate);
  const paid = useLoad(settings.wallet && addresses.length > 0 ? `${settings.network}/${month}/${addresses.join()}` : null,
    async () => paidAmounts(settings, await walletAddress(settings), month, addresses));

  const rows = results.map((r, i) => ({ ...r, paid: paid.data?.[i] ?? 0 }));
  const due = rows.filter((r) => r.amount > 0 && r.paid === 0).slice(0, MAX_BATCH);
  const total = due.reduce((sum, r) => sum + r.amount, 0);
  const { rate, monthlyCap, minActiveSeconds } = settings.affiliate;

  return (
    <Page title="Affiliates" actions={<MonthPicker value={month} onChange={setMonth} />}
      lead={<>{formatEuro(rate)} for every visitor who stayed at least {minActiveSeconds} seconds and played, up to {formatEuro(monthlyCap)} per affiliate and month. <a href="#settings">Change</a></>}>
      <Card title={`Commissions for ${formatMonth(month)}`}>
        {rows.length === 0 ? <Empty>Nobody has come through an affiliate link this month.</Empty> : (
          <>
            <Chart label="Counted visitors per affiliate" spec={ranking(rows.slice(0, MAX_BARS).map((r) => ({ name: shortAddress(r.affiliate), value: r.qualified })), 'Counted visitors')} table={
              <table>
                <thead><tr><th>Affiliate</th><th className="num">Visits</th><th className="num">Counted visitors</th></tr></thead>
                <tbody>{rows.map((r) => <tr key={r.affiliate}><td className="mono">{r.affiliate}</td><td className="num">{formatNumber(r.visits)}</td><td className="num">{formatNumber(r.qualified)}</td></tr>)}</tbody>
              </table>
            } />
            <table>
              <thead><tr><th>Affiliate</th><th className="num">Visits</th><th className="num">Counted</th><th className="num">Commission</th><th>Status</th></tr></thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.affiliate}>
                    <td><Address value={r.affiliate} /></td><td className="num">{formatNumber(r.visits)}</td><td className="num">{formatNumber(r.qualified)}</td>
                    <td className="num">{formatEuro(r.amount)}</td>
                    <td>{r.paid > 0 ? `✓ ${formatEuro(r.paid)} paid` : r.amount > 0 ? 'due' : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
            <Problem text={paid.error && `The payment status is not available: ${paid.error}`} />
            {month === current && due.length > 0 && <Notice>The month is not over yet. Each affiliate can be paid only once per month, so wait until it has ended.</Notice>}
            {due.length > 0 && (
              <button type="button" className="primary" disabled={!paid.data || month === current} onClick={() => setPaying(true)}>
                Pay {formatEuro(total)} to {due.length} {due.length === 1 ? 'affiliate' : 'affiliates'}
              </button>
            )}
          </>
        )}
      </Card>
      <LinkBuilder />
      {paying && <PayAffiliates month={month} payments={due} ready={Boolean(paid.data)} onClose={(done) => { setPaying(false); if (done) paid.reload(); }} />}
    </Page>
  );
}

function PayAffiliates({ month, payments, ready, onClose }: { month: string; payments: Payment[]; ready: boolean; onClose(done: boolean): void }) {
  const { settings, session, archive } = useApp();
  const blocked = useFreshData();
  async function pay() {
    const evidence = await archive(month);
    await sendWithPasskey(settings, session.passkeyId, [...await missingDeployments(settings, ['affiliatePayouts']), ...payAffiliatesCalls(settings, month, payments, evidence)]);
  }
  return (
    <PayDialog title={`Commissions for ${formatMonth(month)}`} confirm="Pay with passkey" onConfirm={pay} onClose={onClose}
      blocked={blocked ?? (ready ? null : 'Checking what has been paid …')}>
      <table>
        <tbody>
          {payments.map((p) => <tr key={p.affiliate}><td className="mono">{p.affiliate}</td><td className="num">{formatEuro(p.amount)}</td></tr>)}
        </tbody>
        <tfoot><tr><th>Total</th><th className="num">{formatEuro(payments.reduce((s, p) => s + p.amount, 0))}</th></tr></tfoot>
      </table>
    </PayDialog>
  );
}

function LinkBuilder() {
  const { games } = useApp();
  const [address, setAddress] = useState('');
  const problem = addressProblem(address.trim());
  return (
    <Card title="Create an affiliate link" hint="Your affiliate sends you their Base address. That is where the commission will go.">
      <Field label="Base address of the affiliate">
        <input className="mono address" value={address} onChange={(e) => setAddress(e.target.value)} placeholder="0x…" spellCheck={false} />
      </Field>
      {address && problem && <p className="hint">{problem}</p>}
      {!problem && games.length === 0 && <NoGames />}
      {!problem && games.map((app) => {
        if (!app.url) return <p key={app.id} className="hint">{app.name}: enter its address in the <a href="#settings">settings</a> first.</p>;
        const link = new URL(app.url);
        link.searchParams.set('ref', address.trim());
        return <div key={app.id} className="copy-row"><span>{app.name}</span><code>{link.href}</code><CopyButton text={link.href} /></div>;
      })}
    </Card>
  );
}
