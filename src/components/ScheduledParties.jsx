import { pollSignal, visiblePoll } from '../services/visiblePoll';
import { useFeature } from '../services/features';
import React, { useEffect, useRef, useState } from 'react';
import { partyLocalTime, partyPushSubscription, requestParties } from '../services/partyClient';
import { getHomeTheme } from '../utils/appearance';
import { getPublicOrigin } from '../desktop/desktop.js';
import { publicOrigin } from '../desktop/desktop.js';
import { isAndroidApp } from '../utils/androidApp';
import { postAndroidNotification } from '../services/androidNotifications';
import LoadingState from './LoadingState';
import { dedupeById } from '../utils/dedupe';

const button = 'inline-flex min-h-12 items-center rounded-xl border border-green-200 px-4 font-bold text-green-900 disabled:opacity-50';
const input = 'block min-h-12 w-full rounded-xl border border-green-200 px-3';
const unavailable = 'Couldn’t load scheduled rooms. Check your connection and try again.';
const displayError = (error) => /fetch|network|load failed/i.test(error.message) ? unavailable : error.message;

function useParties(roomId) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  // A read started before a successful edit must not overwrite that edit.
  const changes = useRef(0);
  function commit(change) {
    changes.current++;
    setData(change);
    setError('');
  }
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = async () => {
      const version = changes.current;
      try {
        const result = await requestParties(roomId ? '/' + roomId : '', { signal: pollSignal(controller.signal) });
        if (controller.signal.aborted || changes.current !== version) return;
        setData(result);
        setError('');
      } catch (failure) {
        if (!controller.signal.aborted && changes.current === version) setError(displayError(failure));
      }
    };
    const stop = visiblePoll(refresh, roomId ? 10000 : 30000);
    return () => { stop(); controller.abort(); };
  }, [roomId, attempt]);
  return { data, error, setData: commit, retry: () => { setError(''); setAttempt((value) => value + 1); } };
}

function PartyError({ error, retry }) {
  return <div className="party-error"><p role="status">{error}</p><button type="button" className={button} onClick={retry}>Try again</button></div>;
}

const missedAfter = 15 * 60 * 1000;
const joinWindow = 24 * 60 * 60 * 1000;

// When Join stops working (M11): the server sends expiresAt (24h after the
// room last emptied, or after the start if never joined). Older servers
// only send everJoined, so fall back to start + 24h for never-joined rooms.
export function partyExpiresAtMs(party) {
  if (party.expiresAt) return Date.parse(party.expiresAt);
  if (party.everJoined === false) return Date.parse(party.startsAt) + joinWindow;
  return null;
}
export function partyExpired(party, now) {
  if (party.expired) return true;
  const expiresAt = partyExpiresAtMs(party);
  return expiresAt !== null && now >= expiresAt;
}

function usePartyClock(parties) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const current = Date.now();
    const transitions = parties.flatMap((party) => [Date.parse(party.startsAt),
      Date.parse(party.startsAt) + missedAfter, partyExpiresAtMs(party)]).filter(Number.isFinite);
    const next = Math.min(...transitions.filter((time) => time > current));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(next - current + 20, 2 ** 30));
    return () => clearTimeout(timer);
  }, [parties, now]);
  return Math.max(now, Date.now());
}

function PartyList({ parties, limit, onPlanAgain, schedulingEnabled = true }) {
  const now = usePartyClock(parties);
  // Event reminder in the Android bar when the server flags a party as
  // starting soon / just started (party.reminder). Once per party.
  useEffect(() => {
    if (!isAndroidApp()) return;
    for (const party of parties) {
      if (!party.reminder) continue;
      const key = `duet-event-notified-${party.roomId}`;
      try {
        if (localStorage.getItem(key)) continue;
        localStorage.setItem(key, '1');
      } catch { /* still notify once this session */ }
      postAndroidNotification('event', {
        eventId: party.roomId,
        title: party.title || 'Scheduled party',
        body: `${party.reminder} · ${partyLocalTime(party.startsAt)}`,
        route: `/party/${party.roomId}`,
      });
    }
  }, [parties]);
  return <ul className="space-y-3">
    {(limit ? parties.slice(0, limit) : parties).map((party) => {
      const start = Date.parse(party.startsAt);
      const status = partyExpired(party, now) ? 'Ended'
        : start > now ? 'Upcoming' : party.everJoined === false && now >= start + missedAfter ? 'Missed' : 'Live now';
      return (
        <li key={party.roomId}>
          <a className="party-list-row" href={`/party/${party.roomId}`}>
            <strong>{party.title}</strong><span>{partyLocalTime(party.startsAt)}</span>
            <small>{status === 'Live now' ? 'Live now — Join' : status}</small>
          </a>
          {(status === 'Missed' || status === 'Ended') && (!schedulingEnabled
            ? <p role="status">Scheduling new rooms is currently disabled, so this party cannot be planned again yet.</p>
            : onPlanAgain
              ? <button type="button" className={button} onClick={() => onPlanAgain(party.title)}>Plan again</button>
              : <a className={button} href={`/scheduled?title=${encodeURIComponent(party.title)}#plan-party`}>Plan again</a>)}
          {party.reminder && <p role="status">{party.reminder}</p>}
        </li>
      );
    })}
  </ul>;
}

export function ComingUp() {
  const schedulingEnabled = useFeature('scheduling');
  const { data, error, retry } = useParties();
  // Upcoming (plus just-started) only, oldest first (M10): parties from
  // earlier in the 24h window must not crowd out genuinely upcoming ones.
  const upcoming = (data?.parties ?? [])
    .filter((party) => Date.parse(party.startsAt) >= Date.now() - missedAfter && !partyExpired(party, Date.now()))
    .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt));
  return <section className="home-shell home-upcoming" aria-label="Coming Up">
    <h2 className="text-2xl font-bold">Coming Up</h2>
    <a className="inline-flex min-h-12 items-center font-bold" href="/scheduled">Scheduled rooms</a>
    {error && !data ? <PartyError error={error} retry={retry} /> : upcoming.length > 0
      ? <PartyList parties={upcoming} limit={3} schedulingEnabled={schedulingEnabled} />
      : data && <p className="home-upcoming-empty">No upcoming rooms yet. <a href="/scheduled">Schedule one</a>.</p>}
  </section>;
}

function joinParty(roomId) {
  try {
    const token = sessionStorage.getItem(`duet_party_host_${roomId}`) || localStorage.getItem(`duet_party_host_${roomId}`);
    if (token) {
      sessionStorage.setItem('duet_active_session', JSON.stringify({ roomCode: roomId, sessionToken: token }));
      sessionStorage.setItem(`duet_party_host_${roomId}`, token);
      localStorage.removeItem(`duet_party_host_${roomId}`);
    }
  } catch { /* Device storage may be unavailable. */ }
  window.location.assign(`/room/${roomId}`);
}

function saveCalendar(party) {
  const escape = (text) => text.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, '\\$&');
  const stamp = (date) => new Date(date).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const content = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Duet//Listening party//EN', 'BEGIN:VEVENT',
    `UID:${party.roomId}@duet-music-app.pages.dev`, `DTSTAMP:${stamp(Date.now())}`, `DTSTART:${stamp(party.startsAt)}`,
    `SUMMARY:${escape(party.title)}`, `URL:${getPublicOrigin()}/party/${party.roomId}`, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  const url = URL.createObjectURL(new Blob([content], { type: 'text/calendar;charset=utf-8' }));
  Object.assign(document.createElement('a'), { href: url, download: 'duet-party.ics' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function PartyInvite({ roomId }) {
  const { data, error, setData, retry } = useParties(roomId);
  const [feedback, setFeedback] = useState('');
  const [working, setWorking] = useState(false);
  const party = data?.party;
  const now = usePartyClock(party ? [party] : []);
  if (!party) return error ? <PartyError error={error} retry={retry} /> : <p role="status">Opening your party invite…</p>;
  const expired = partyExpired(party, now);
  const canJoin = !expired && (party.joinOpen || Date.parse(party.startsAt) <= now);
  return <>
    <h1 className="text-3xl font-bold text-green-900">{party.title}</h1>
    <p>{partyLocalTime(party.startsAt)}</p>
    {party.note && <p>{party.note}</p>}
    {party.reminder && !expired && <p role="status">{party.reminder}</p>}
    {expired && <p role="status">This party has ended. <a href={`/scheduled?title=${encodeURIComponent(party.title)}#plan-party`}>Plan it again</a></p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={button} disabled={!canJoin} onClick={() => joinParty(roomId)}>Join room</button>
      {!expired && <button type="button" className={button} onClick={() => saveCalendar(party)}>Add to calendar</button>}
      {!canJoin && !expired && <button type="button" className={button} disabled={working || party.reminded} onClick={async () => {
        setWorking(true);
        try {
          const subscription = await partyPushSubscription(data.pushPublicKey).catch(() => null);
          await requestParties(`/${roomId}/remind`, { method: 'POST', data: { subscription } });
          setData(current => ({ ...current, party: { ...current.party, reminded: true } }));
          setFeedback(subscription ? 'Reminder set.' : 'You’ll see reminders in Duet.');
        } catch (failure) { setFeedback(failure.message); }
        finally { setWorking(false); }
      }}>{party.reminded ? 'Reminder set' : 'Remind me'}</button>}
    </div>
    {feedback && <p role="status">{feedback}</p>}
  </>;
}

function PartyPlanner() {
  const schedulingEnabled = useFeature('scheduling');
  const { data, error, setData, retry } = useParties();
  const [created, setCreated] = useState(null);
  const [title, setTitle] = useState(() => (new URLSearchParams(location.search).get('title') ?? '').slice(0, 70));
  const titleInput = useRef(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const planning = useRef(false);
  async function plan(event) {
    event.preventDefault();
    if (planning.current) return;
    const formElement = event.currentTarget;
    const form = new FormData(formElement);
    planning.current = true;
    setBusy(true);
    setFeedback('');
    try {
      const startsAt = new Date(`${form.get('date')}T${form.get('time')}`).toISOString();
      const result = await requestParties('', { method: 'POST', data: { title: form.get('title'), note: form.get('note'), startsAt } });
      try {
        sessionStorage.setItem(`duet_party_host_${result.party.roomId}`, result.sessionToken);
        setFeedback('Room scheduled. Keep this tab open to retain host access.');
      } catch { setFeedback('Room scheduled. This browser could not save host access.'); }
      setCreated(result.party);
      // Clear the form so a second tap / re-submit cannot duplicate the
      // party; the Share invite below belongs to the party just created.
      formElement.reset();
      setTitle('');
      setData(current => ({
        ...current,
        parties: [...(current?.parties ?? []).filter(item => item.roomId !== result.party.roomId), result.party]
          .sort((a, b) => Date.parse(a.startsAt) - Date.parse(b.startsAt)),
      }));
    } catch (failure) { setFeedback(displayError(failure)); }
    finally { planning.current = false; setBusy(false); }
  }
  return <>
    <h1 className="text-3xl font-bold text-green-900">Scheduled rooms</h1>
    <div className="party-workspace">
    {schedulingEnabled ? <form id="plan-party" className="party-card space-y-3" onSubmit={plan}
      onChange={() => { if (created) setCreated(null); }}>
      <h2 className="text-xl font-bold">Plan a Party</h2>
      <label className="block">Room name<input ref={titleInput} className={input} name="title" placeholder="Friday listening room" maxLength={70} value={title} onChange={(event) => setTitle(event.target.value)} required /></label>
      <div className="party-date-fields">
        <label>Date<input className={input} name="date" type="date" required /></label>
        <label>Time<input className={input} name="time" type="time" required /></label>
      </div>
      <label className="block">Note (optional)<textarea className={input} name="note" maxLength={280} /></label>
      <button type="submit" data-tone="primary" disabled={busy} aria-busy={busy}>{busy ? 'Planning…' : 'Plan party'}</button>
    {created && <button type="button" className={button} onClick={async () => {
      const url = `${getPublicOrigin()}/party/${created.roomId}`;
      try {
        if (navigator.share) await navigator.share({ title: created.title, url });
        else { await navigator.clipboard.writeText(url); setFeedback('Invite link copied.'); }
      } catch (failure) { if (failure.name !== 'AbortError') setFeedback(url); }
    }}>Share invite</button>}
    {feedback && <p role="status">{feedback}</p>}
    </form> : <p>Scheduling new rooms is currently disabled.</p>}
    <section className="party-card space-y-3" aria-labelledby="parties-list">
      <h2 id="parties-list" className="text-xl font-bold">Your schedule</h2>
      {error && <PartyError error={error} retry={retry} />}
      {data?.parties.length ? <PartyList parties={dedupeById(data.parties)} schedulingEnabled={schedulingEnabled} onPlanAgain={(name) => {
        setCreated(null);
        setFeedback('');
        setTitle(name);
        titleInput.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
        titleInput.current?.focus();
      }} /> : data ? <p role="status">No scheduled rooms yet.</p> : error ? null : <LoadingState label="Loading your schedule…" onRetry={retry} />}
    </section>
    </div>
  </>;
}

export default function ScheduledParties({ roomId, appearance = getHomeTheme() }) {
  return <main className="duet-library" data-theme={appearance}>
    <div className="duet-library-inner party-page space-y-5">
      <a className="duet-back-link inline-flex min-h-12 items-center" href={roomId ? '/scheduled' : '/studio'}>
        {roomId ? 'Scheduled rooms' : 'Back to lobby'}
      </a>
      {roomId ? <PartyInvite roomId={roomId} /> : <PartyPlanner />}
    </div>
  </main>;
}
