import { useCallback, useEffect, useState } from 'react';
import type { Settings } from './data/settings';
import type { Session } from './identity/identity';
import { AppProvider, useApp } from './state';
import { Activity } from './views/Activity';
import { Affiliates } from './views/Affiliates';
import { Contests } from './views/Contests';
import { Donations } from './views/Donations';
import { Feedback } from './views/Feedback';
import { Leaderboard } from './views/Leaderboard';
import { Login } from './views/Login';
import { Overview } from './views/Overview';
import { SettingsView } from './views/SettingsView';
import { NETWORKS } from './chain/networks';

const VIEWS = {
  overview: { title: 'Overview', view: Overview },
  activity: { title: 'Activity', view: Activity },
  feedback: { title: 'Feedback', view: Feedback },
  leaderboard: { title: 'Leaderboard', view: Leaderboard },
  affiliates: { title: 'Affiliates', view: Affiliates },
  contests: { title: 'Contests', view: Contests },
  donations: { title: 'Donations', view: Donations },
  settings: { title: 'Settings', view: SettingsView },
} as const;
type ViewId = keyof typeof VIEWS;

export function App() {
  const [initial, setInitial] = useState<{ session: Session; settings: Settings } | null>(null);
  const signOut = useCallback(() => setInitial(null), []);
  if (!initial) return <Login onDone={setInitial} />;
  return <AppProvider initial={initial} onSignOut={signOut}><Shell /></AppProvider>;
}

function Shell() {
  const { settings, feedbacks, live, syncing, syncError, sync, signOut } = useApp();
  const fresh = feedbacks.filter((f) => !(f.id in settings.feedbackDone)).length;
  const id = useRoute();
  const { view: View } = VIEWS[id];
  useEffect(() => { document.title = `${VIEWS[id].title} · Crypto Manager`; }, [id]);
  return (
    <div className="shell">
      <nav aria-label="Sections">
        <strong className="brand">Crypto Manager</strong>
        {Object.entries(VIEWS).map(([key, { title }]) => (
          <a key={key} href={`#${key}`} aria-current={key === id ? 'page' : undefined}>{title}{key === 'feedback' && fresh > 0 && <span className="count" title={`${fresh} new`}>{fresh > 99 ? '99+' : fresh}</span>}</a>
        ))}
        <div className="nav-foot">
          <span className={`chip ${NETWORKS[settings.network].test ? '' : 'live'}`}>{NETWORKS[settings.network].name}</span>
          <span className="connection" data-live={live > 0} role="status" title={`Connected to ${live} of ${settings.relays.length} relays`}>{live > 0 ? 'Live' : 'Connecting …'}</span>
          <button type="button" className="small" disabled={syncing} onClick={() => sync()}>{syncing ? 'Loading …' : 'Fetch new data'}</button>
          <button type="button" className="small" onClick={signOut}>Sign out</button>
        </div>
      </nav>
      <main>
        {syncError && <div className="notice warning" role="status"><span aria-hidden="true">⚠</span><div>{syncError}</div></div>}
        <View />
      </main>
    </div>
  );
}

function useRoute(): ViewId {
  const read = (): ViewId => {
    const id = location.hash.slice(1);
    return id in VIEWS ? (id as ViewId) : 'overview';
  };
  const [id, setId] = useState(read);
  useEffect(() => {
    const update = () => setId(read());
    addEventListener('hashchange', update);
    return () => removeEventListener('hashchange', update);
  }, []);
  return id;
}
