import { getGlassAppearance } from '../utils/appearance';
import React, { useEffect, useState } from 'react';
import { accountClient } from '../services/accountClient';
import { Mail, Flag, Shield, Music, ChartColumn, Activity, BellRing, CalendarDays, ClipboardList, Disc3, LayoutDashboard, Radio, Users } from 'lucide-react';
import { useCommunitySession } from '../services/communityClient';
import { API_URL } from '../services/apiClient';
import './AdminPage.css';

const rooms = [['Room', r => r.roomName], ['Code', r => r.roomCode], ['Listeners', r => r.listenerCount],
  ['Now playing', r => r.track?.title], ['Access', r => r.requireApproval ? 'Host approval' : 'Open']];
const date = value => new Date(value).toLocaleString();
const sections = {
  overview: { title: 'Overview', icon: LayoutDashboard, columns: rooms },
  users: { title: 'Listeners', icon: Users, search: 'Name or username', columns: [
    ['Name', r => r.name], ['Username', r => r.username ? '@' + r.username : r.handle], ['Posts', r => r._count.posts], ['Followers', r => r._count.followers],
  ] },
  rooms: { title: 'Live rooms', icon: Radio, search: 'Room name or code', columns: rooms },
  community: { title: 'Community', icon: Disc3, search: 'Post text or author', columns: [
    ['Post', r => <>{r.text || r.song?.title || 'Media post'}{!r.hidden && r.photo && <a href={API_URL + '/api/community/posts/' + encodeURIComponent(r.id) + '/photo'} target="_blank" rel="noreferrer"> View attachment</a>}</>], ['Author', r => r.author.username ? '@' + r.author.username : r.author.handle], ['Published', r => date(r.createdAt)],
    ['Likes', r => r._count.likes], ['Comments', r => r._count.comments],
  ] },
  events: { title: 'Scheduled rooms', icon: CalendarDays, search: 'Event name', columns: [['Event', r => r.title], ['Starts', r => date(r.startsAt)]] },
  features: { title: 'Feature switches', icon: Shield, columns: [
    ['Feature', row => row.label], ['Status', row => row.enabled ? 'Enabled' : 'Disabled'],
  ] },
  bugs: { title: 'Bug reports', icon: ClipboardList, columns: [
    ['Description', r => r.description || 'Diagnostics only'], ['Version', r => r.version],
    ['Platform', r => r.platform], ['Status', r => r.status], ['Reported', r => date(r.createdAt)],
  ] },
  reports: { title: 'Reports', icon: Flag, columns: [
    ['Reason', r => r.reason], ['Post', r => <a href={'/admin/community?post=' + encodeURIComponent(r.postId)}>Review post</a>], ['Status', r => r.status], ['Reported', r => date(r.createdAt)],
  ] },
  team: { title: 'Team', icon: Shield, columns: [['Account ID', r => r.userId], ['Role', r => r.role]] },
  announcements: { title: 'Announcements', icon: BellRing, columns: [
    ['Message', r => r.text], ['Status', r => r.active ? 'Published' : 'Withdrawn'], ['Date', r => date(r.createdAt)],
  ] },
  music: { title: 'Top tracks', icon: Music, columns: [
    ['Track', r => r.title], ['Artist', r => r.artist], ['Plays', r => r._count.id], ['Minutes played', r => Math.round(r._sum.secondsListened / 60)],
  ] },
  analytics: { title: 'Playback analytics', icon: ChartColumn, columns: [
    ['Source', r => r.source], ['Plays', r => r._count.id], ['Hours played', r => (r._sum.secondsListened / 3600).toFixed(1)],
  ] },
  emails: { title: 'Email alerts', icon: Mail },
  health: { title: 'System health', icon: Activity },
  audit: { title: 'Audit log', icon: ClipboardList, columns: [
    ['Action', r => r.action], ['Page', r => r.target], ['Admin account ID', r => r.actorId], ['Time', r => date(r.createdAt)],
  ] },
};

function VerifyAdmin() {
  const [factor, setFactor] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function verify(event) {
    event.preventDefault();
    const code = new FormData(event.currentTarget).get('code');
    setBusy(true);
    setError('');
    try {
      const { auth } = await accountClient();
      if (!factor) {
        const list = await auth.mfa.listFactors();
        if (list.error) throw list.error;
        if (list.data.totp.length) return setFactor(list.data.totp[0]);
        const enrollment = await auth.mfa.enroll({ factorType: 'totp', issuer: 'Duet' });
        if (enrollment.error) throw enrollment.error;
        setFactor(enrollment.data);
      } else {
        const result = await auth.mfa.challengeAndVerify({ factorId: factor.id, code });
        if (result.error) throw result.error;
        window.location.reload();
      }
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <form className="admin-state" onSubmit={verify}>
    <h2>Verify your identity</h2>
    {factor?.totp?.qr_code && <><p>Scan this QR code with your authenticator app.</p><img alt="Authenticator setup" width="200" src={factor.totp.qr_code} /></>}
    {factor && <label>Authenticator code <input name="code" autoComplete="one-time-code" inputMode="numeric" pattern="[0-9]{6}" required /></label>}
    <button disabled={busy}>{busy ? 'Checking…' : factor ? 'Verify code' : 'Set up or verify authenticator'}</button>
    {error && <p role="alert">{error}</p>}
  </form>;
}

function AdminAction({ action, label, target, token, onDone }) {
  const dialog = React.useRef(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      const response = await fetch(API_URL + '/api/admin/actions', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, ...fields, target: target || fields.target }),
      });
      if (!response.ok) throw new Error('Unable to apply this change. Check your permissions and try again.');
      dialog.current.close();
      onDone();
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <><button type="button" onClick={() => dialog.current.showModal()}>{label}</button>
    <dialog ref={dialog} aria-label={label} className="admin-modal">
      <form onSubmit={submit}>
        <h2>{label}</h2>
        {target ? <p>{target}</p> : <label>{action === 'grant' ? 'Supabase account ID' : 'Message for all listeners'}
          <textarea name="target" required maxLength={500} /></label>}
        {action === 'grant' && <label>Role<select name="role"><option>Analyst</option><option>Moderator</option><option>Admin</option></select></label>}
        <label>Reason for audit log<textarea name="reason" required minLength={3} maxLength={250} /></label>
        {error && <p role="alert">{error}</p>}
        <button disabled={busy}>{busy ? 'Saving…' : 'Confirm'}</button>
        <button type="button" disabled={busy} onClick={() => dialog.current.close()}>Cancel</button>
      </form>
    </dialog></>;
}

function TestEmail({ token, enabled, configured }) {
  const [pending, setPending] = useState(false);
  const [feedback, setFeedback] = useState(null);
  const [cooldown, setCooldown] = useState(false);
  const sending = React.useRef(false);
  useEffect(() => {
    if (!cooldown) return;
    const timer = setTimeout(() => setCooldown(false), 60000);
    return () => clearTimeout(timer);
  }, [cooldown]);
  async function send() {
    if (sending.current || cooldown || !enabled || !configured) return;
    sending.current = true;
    setPending(true);
    setFeedback(null);
    try {
      const response = await fetch(API_URL + '/api/admin/emails/test', {
        method: 'POST', headers: { Authorization: 'Bearer ' + token },
        signal: AbortSignal.timeout(75000), // D4: outlast a cold start; retrying could send twice
      });
      const result = await response.json().catch(() => null);
      if (response.ok && result?.accepted === true) {
        setFeedback({ text: 'Provider accepted the test. Check your inbox and spam folder for “Duet test notification”.' });
      } else {
        setFeedback({ error: true, text: result?.error || 'Could not confirm the send. Check your inbox before retrying.' });
      }
    } catch {
      setFeedback({ error: true, text: 'Could not confirm the send. Check your inbox before retrying.' });
    } finally {
      setPending(false);
      setCooldown(true);
      sending.current = false;
    }
  }
  return <section className="admin-state admin-mail-status admin-mail-test" aria-labelledby="test-email-title">
    <div>
      <h2 id="test-email-title">Test email delivery</h2>
      <p>{!enabled ? 'Delivery is paused.' : !configured ? 'Complete email configuration to run a test.'
        : 'Send one notification to your own verified owner email. You can send one test per minute.'}</p>
      {feedback && <p role={feedback.error ? 'alert' : 'status'}>{feedback.text}</p>}
    </div>
    <button type="button" disabled={pending || cooldown || !enabled || !configured} onClick={send}>
      {pending ? 'Sending…' : cooldown ? 'Wait a minute' : 'Send test email'}
    </button>
  </section>;
}

function OwnerControl({ token, path, label, enabled, onDone }) {
  const [email, setEmail] = useState(undefined);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  async function run() {
    setBusy(true);
    setError('');
    try {
      const headers = { Authorization: 'Bearer ' + token };
      const options = onDone ? { method: 'PUT', body: JSON.stringify({ enabled }) } : {};
      if (onDone) headers['Content-Type'] = 'application/json';
      const response = await fetch(API_URL + '/api/admin' + path, { ...options, headers });
      if (!response.ok) throw new Error('Could not complete the request. Try again.');
      if (onDone) onDone();
      else setEmail((await response.json()).email ?? 'No account email');
    } catch (failure) { setError(failure.message); }
    finally { setBusy(false); }
  }
  return <>
    {email === undefined ? <button type="button" disabled={busy} onClick={run}>{busy ? 'Working...' : label}</button> :
      <span role="status" className="admin-email">{email}</span>}
    {error && <p role="alert">{error}</p>}
  </>;
}

const rowActions = {
  community: row => row.hidden ? ['restore', 'Restore post', row.id] : ['hide', 'Hide post', row.id],
  bugs: row => row.status === 'Open' ? ['resolveBug', 'Resolve bug', row.id] : ['reopenBug', 'Reopen bug', row.id],
  reports: row => row.status === 'Open' ? ['resolve', 'Resolve report', row.id] : ['reopen', 'Reopen report', row.id],
  users: row => row.postingRestricted ? ['reinstate', 'Allow posting', row.handle] : ['restrict', 'Restrict posting', row.handle],
  rooms: row => ['close', 'Close room', row.roomCode],
  announcements: row => row.active && ['withdraw', 'Withdraw', row.id],
  team: row => ['revoke', 'Revoke access', row.userId],
};

function BugDetails({ id, token }) {
  const [report, setReport] = useState(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  async function view() {
    setBusy(true);
    setFailed(false);
    try {
      const response = await fetch(API_URL + '/api/admin/bugs/' + encodeURIComponent(id), {
        headers: { Authorization: 'Bearer ' + token }, signal: AbortSignal.timeout(15000),
      });
      if (!response.ok) throw new Error();
      setReport(await response.json());
    } catch { setFailed(true); }
    finally { setBusy(false); }
  }
  if (!report) return <button disabled={busy} onClick={view}>{busy ? 'Loading…' : failed ? 'Retry details' : 'View details'}</button>;
  return <div style={{ width: 'min(65vw, 540px)' }}>
    <button onClick={() => setReport(null)}>Hide details</button>
    <p>{report.page}</p>
    <pre style={{ whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' }}>{report.errors}</pre>
    {/^data:image\/(jpeg|png|webp);base64,/.test(report.screenshot) &&
      <img style={{ width: '100%' }} alt="Submitted screenshot" src={report.screenshot} />}
  </div>;
}

export default function AdminPage({ path }) {
  const page = path.slice(7) || 'overview';
  const [offset, setOffset] = useState(0);
  const section = Object.hasOwn(sections, page) ? sections[page] : null;
  const session = useCommunitySession();
  const token = session?.access_token;
  const [copied, setCopied] = useState(false);
  const [search, setSearch] = useState(() => page === 'community' ? new URLSearchParams(location.search).get('post') || '' : '');
  const [result, setResult] = useState(null);
  const [revision, refresh] = useState(0);
  useEffect(() => {
    if (!token || !section) return;
    const controller = new AbortController();
    fetch(API_URL + '/api/admin/' + page + '?' + new URLSearchParams({ q: search, ...(page === 'bugs' && { offset }) }), {
      headers: { Authorization: 'Bearer ' + token }, signal: controller.signal,
    }).then(async response => {
      const body = await response.json().catch(() => ({}));
      if (body.mfa) return setResult({ token, page, offset, search, revision, mfa: true });
      if (!response.ok) throw new Error(body.error || 'Admin data could not be loaded.');
      if (!controller.signal.aborted) setResult({ token, page, offset, search, revision, body });
    }).catch(error => {
      if (!controller.signal.aborted) setResult({ token, page, offset, search, revision, error: error.message });
    });
    return () => controller.abort();
  }, [page, offset, section, search, token, revision]);

  const current = result && result.page === page && result.offset === offset && result.token === token && result.search === search && result.revision === revision ? result : null;
  const body = current?.body;
  const actionProps = { token, onDone: () => refresh(value => value + 1) };
  const columns = [...(section?.columns || [])];
  if (body && page === 'bugs') columns.push(['Diagnostics', row =>
    <BugDetails key={token + row.id} id={row.id} token={token} />]);
  if (body?.role === 'Owner' && page === 'users') columns.push(['Account email', row =>
    <OwnerControl key={token} token={token} path={'/users/' + encodeURIComponent(row.handle) + '/email'} label="Show email" />]);
  if (body?.role === 'Owner' && page === 'features') columns.push(['Action', row =>
    <OwnerControl token={token} path={'/features/' + row.key} enabled={!row.enabled}
      label={row.enabled ? 'Disable ' + row.label : 'Enable ' + row.label} onDone={actionProps.onDone} />]);
  if (body && rowActions[page] && body.role !== 'Analyst') columns.push(['Action', row => {
    const action = rowActions[page](row);
    return action ? <AdminAction {...actionProps} action={action[0]} label={action[1]} target={action[2]} /> : '—';
  }]);
  return <div className="admin-shell" data-glass={getGlassAppearance() ? 'on' : 'off'}>
    <aside className="admin-rail">
      <a className="admin-brand" href="/admin"><img src="/duet-icon.svg" width="34" height="34" alt="" /> Duet Admin</a>
      <nav aria-label="Admin sections">
        {Object.entries(sections).filter(([key]) => body ? body.pages.includes(key) : key === 'overview').map(([key, { title, icon: Icon }]) => <a key={key}
          href={key === 'overview' ? '/admin' : '/admin/' + key} aria-current={key === page ? 'page' : undefined}>
          <Icon size={18} aria-hidden="true" />{title}
        </a>)}
      </nav>
      <a className="admin-back" href="/studio">Back to Studio</a>
    </aside>
    <main className="admin-main">
      <header><div><p>{body?.role || 'Duet administration'}</p><h1>{section?.title || 'Page not found'}</h1></div>
        {token && section && <button type="button" onClick={() => refresh(value => value + 1)}>Refresh</button>}
      </header>
      {session === undefined && <p role="status">Checking your session…</p>}
      {session === null && <section className="admin-state"><BellRing aria-hidden="true" /><h2>Sign in to continue</h2>
        <a href="/sign-in" onClick={() => {
          try {
            const post = page === 'community' && new URLSearchParams(location.search).get('post');
            const target = post ? path + '?post=' + encodeURIComponent(post) : path;
            sessionStorage.setItem('duet-admin-return', JSON.stringify({ started: Date.now(), path: target }));
          } catch { /* Sign-in can continue without storage. */ }
        }}>Open Duet sign-in</a></section>}
      {token && section && <>{section.search && <form className="admin-search" onSubmit={event => {
        event.preventDefault();
        setSearch(String(new FormData(event.currentTarget).get('q')).trim());
      }}><label>Search<input name="q" defaultValue={search} placeholder={section.search} maxLength={100} /></label><button>Search</button></form>}
        {!current && <p role="status">Loading {section.title.toLowerCase()}…</p>}
         {current?.mfa && <VerifyAdmin />}
        {current?.error && <div className="admin-state"><p role="alert">{current.error}</p>
          <p>{session.user.id}</p><button onClick={async () => {
            try { await navigator.clipboard.writeText(session.user.id); setCopied(true); } catch { setCopied(false); }
          }}>{copied ? 'Copied' : 'Copy account ID'}</button></div>}
        {body && page === 'features' && <p>Community controls the feed, posts and saved posts. Profiles, people search and friend requests stay available when the feed is off. Friends also controls access to dedications. Open apps refresh within 30 seconds.</p>}
        {body && page === 'team' && <AdminAction {...actionProps} action="grant" label="Assign role" />}
        {body && page === 'announcements' && <AdminAction {...actionProps} action="publish" label="Publish announcement" />}
        {body?.metrics && <dl className="admin-metrics">{Object.entries(body.metrics).map(([label, value]) =>
          <div key={label}><dt>{label}</dt><dd>{typeof value === 'number' ? value.toLocaleString() : value}</dd></div>
        )}</dl>}
        {body && page === 'emails' && <>
          <section className="admin-state admin-mail-status">
            <div>
              <h2>{body.enabled ? 'Email delivery enabled' : 'Email delivery paused'}</h2>
              <p>Pausing stops new batches. Pending alerts can be sent after you resume and expire after 23 hours.</p>
              <p>Configuration checks saved settings only. Queue counts exclude completed deliveries.</p>
            </div>
            {body.role === 'Owner' && <OwnerControl token={token} path="/features/offlineEmails"
              label={body.enabled ? 'Pause delivery' : 'Resume delivery'} enabled={!body.enabled} onDone={actionProps.onDone} />}
          </section>
          {body.role === 'Owner' && <TestEmail token={token} enabled={body.enabled}
            configured={body.metrics?.Configuration === 'Configured'} />}
          <section className="admin-mail-previews" aria-label="Invitation previews">
            {body.previews.map((html, i) => {
              const label = i ? 'Host approval required' : 'Open room';
              return <figure key={label}>
                <figcaption>{label}</figcaption>
                <iframe title={label + ' email preview'} sandbox="" srcDoc={html} tabIndex={-1} inert="" />
              </figure>;
            })}
          </section>
        </>}
        {body?.rows && <section className="admin-table">
          <h2>{page === 'overview' ? 'Public rooms live' : section.title}</h2>
          {body.rows.length ? <div className="admin-scroll" tabIndex={0} role="region" aria-label={section.title + ' table'}>
            <table><thead><tr>{columns.map(([label]) => <th key={label} scope="col">{label}</th>)}</tr></thead>
              <tbody>{body.rows.map((row, index) => <tr key={row.id || row.roomCode || row.handle || row.userId || row.key || index}>
                {columns.map(([label, value]) => <td key={label}>{value(row) || (value(row) === 0 ? 0 : '—')}</td>)}
              </tr>)}</tbody>
            </table></div> : <p>No results.</p>}
          {page === 'bugs' && <nav aria-label="Bug report pages">
            <button disabled={!offset} onClick={() => setOffset(offset - 20)}>Previous</button>
            <button disabled={!body.hasMore} onClick={() => setOffset(offset + 20)}>Next</button>
          </nav>}
        </section>}
      </>}
    </main>
  </div>;
}
