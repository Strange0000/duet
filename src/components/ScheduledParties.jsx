import React, { useEffect, useState } from 'react';
import { ArrowLeft, ArrowUpRight, CalendarDays, Radio } from 'lucide-react';
import { ErrorNotice } from './Errors';
import './ScheduledParties.css';
import { partyLocalTime, partyPushSubscription, requestParties } from '../services/partyClient';

const button = 'party-button';
const input = 'party-input';

function PartyDate({ startsAt }) {
  const date = new Date(startsAt);
  return (
    <time dateTime={startsAt} className="party-date" aria-hidden="true">
      <strong>{date.getDate()}</strong>
      <span>{date.toLocaleDateString(undefined, { month: 'short' })}</span>
    </time>
  );
}

function useParties(roomId) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => requestParties(roomId ? `/${roomId}` : '', { signal: controller.signal })
      .then((result) => { if (!controller.signal.aborted) { setData(result); setError(''); } })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
    refresh();
    const interval = setInterval(refresh, roomId ? 10000 : 30000);
    return () => { clearInterval(interval); controller.abort(); };
  }, [roomId, attempt]);
  return { data, error, setData, retry: () => setAttempt((value) => value + 1) };
}

function PartyList({ parties, limit }) {
  return <ul className="party-list">
    {(limit ? parties.slice(0, limit) : parties).map((party) => (
      <li key={party.roomId}>
        <a className="party-list-link" href={`/party/${party.roomId}`}>
          <PartyDate startsAt={party.startsAt} />
          <span><strong>{party.title}</strong><small>{partyLocalTime(party.startsAt)}</small></span>
          <ArrowUpRight size={17} aria-hidden="true" />
        </a>
        {party.reminder && <p role="status">{party.reminder}</p>}
      </li>
    ))}
  </ul>;
}

export function ComingUp() {
  const { data } = useParties();
  const upcoming = data?.parties.filter((party) => Date.parse(party.startsAt) > Date.now() - 900000) ?? [];
  return <section className="home-shell party-home" aria-label="Coming Up">
    <div className="party-home-heading">
      <h2>Coming Up</h2>
      <a className="party-button" href="/scheduled"><CalendarDays size={17} aria-hidden="true" /> Scheduled rooms</a>
    </div>
    {upcoming.length > 0 && <PartyList parties={upcoming} limit={3} />}
  </section>;
}

function joinParty(roomId) {
  try {
    const token = localStorage.getItem(`duet_party_host_${roomId}`);
    if (token) sessionStorage.setItem('duet_active_session', JSON.stringify({ roomCode: roomId, sessionToken: token }));
  } catch { /* Device storage may be unavailable. */ }
  window.location.assign(`/room/${roomId}`);
}

function saveCalendar(party) {
  const escape = (text) => text.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/[,;]/g, '\\$&');
  const stamp = (date) => new Date(date).toISOString().replace(/[-:]|\.\d{3}/g, '');
  const content = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Duet//Listening party//EN', 'BEGIN:VEVENT',
    `UID:${party.roomId}@duet-music-app.pages.dev`, `DTSTAMP:${stamp(Date.now())}`, `DTSTART:${stamp(party.startsAt)}`,
    `SUMMARY:${escape(party.title)}`, `URL:${location.origin}/party/${party.roomId}`, 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  const url = URL.createObjectURL(new Blob([content], { type: 'text/calendar;charset=utf-8' }));
  Object.assign(document.createElement('a'), { href: url, download: 'duet-party.ics' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function PartyInvite({ roomId }) {
  const { data, error, setData, retry } = useParties(roomId);
  const [feedback, setFeedback] = useState('');
  const [actionError, setActionError] = useState('');
  const [working, setWorking] = useState(false);
  const party = data?.party;
  if (!party) return <section className="party-card">
    <h1>Party invite</h1>
    {error ? <><ErrorNotice>{error}</ErrorNotice><button type="button" className={button} onClick={retry}>Try again</button></>
      : <p role="status">Opening your party invite…</p>}
  </section>;
  const canJoin = party.joinOpen || Date.parse(party.startsAt) <= Date.now();
  return <section className="party-card party-invite">
    <PartyDate startsAt={party.startsAt} />
    <h1>{party.title}</h1>
    <p className="party-invite-status" data-open={canJoin}>{canJoin ? 'Room is open' : 'Room opens at the scheduled time'}</p>
    <p>{partyLocalTime(party.startsAt)}</p>
    {party.note && <p>{party.note}</p>}
    {party.reminder && <p role="status">{party.reminder}</p>}
    <div className="party-actions">
      <button type="button" className={button} data-primary disabled={!canJoin} onClick={() => joinParty(roomId)}>Join room</button>
      <button type="button" className={button} onClick={() => saveCalendar(party)}>Add to calendar</button>
      {!canJoin && <button type="button" className={button} disabled={working || party.reminded} onClick={async () => {
        setWorking(true);
        setActionError('');
        try {
          const subscription = await partyPushSubscription(data.pushPublicKey).catch(() => null);
          await requestParties(`/${roomId}/remind`, { method: 'POST', data: { subscription } });
          setData({ ...data, party: { ...party, reminded: true } });
          setFeedback(subscription ? 'Reminder set.' : 'You’ll see reminders in Duet.');
        } catch (failure) { setActionError(failure.message); }
        finally { setWorking(false); }
      }}>{party.reminded ? 'Reminder set' : 'Remind me'}</button>}
    </div>
    {feedback && <p className="party-feedback" role="status">{feedback}</p>}
    {(actionError || error) && <ErrorNotice>{actionError || error}</ErrorNotice>}
  </section>;
}

function PartyPlanner() {
  const { data, error, setData, retry } = useParties();
  const [created, setCreated] = useState(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [actionError, setActionError] = useState('');
  async function plan(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setFeedback('');
    setActionError('');
    try {
      const startsAt = new Date(`${form.get('date')}T${form.get('time')}`).toISOString();
      const result = await requestParties('', { method: 'POST', data: { title: form.get('title'), note: form.get('note'), startsAt } });
      localStorage.setItem(`duet_party_host_${result.party.roomId}`, result.sessionToken);
      setCreated(result.party);
      setData({ parties: [...(data?.parties ?? []), result.party] });
    } catch (failure) { setActionError(failure.message); }
    finally { setBusy(false); }
  }
  return <>
    <div className="party-page-title"><h1>Scheduled rooms</h1><p>Pick a time and invite people to listen with you.</p></div>
    <div className="party-grid">
      <section className="party-card" aria-labelledby="party-plan-title">
        <form className="party-form" onSubmit={plan}>
          <h2 id="party-plan-title">Plan a Party</h2>
          <label>Room name<input className={input} name="title" maxLength={70} required /></label>
          <div className="party-form-time">
            <label>Date<input className={input} name="date" type="date" required /></label>
            <label>Time<input className={input} name="time" type="time" required /></label>
          </div>
          <label>Note (optional)<textarea className={input} name="note" maxLength={280} rows={3} /></label>
          <button type="submit" className={button} data-primary disabled={busy}>{busy ? 'Planning party…' : 'Plan party'}</button>
        </form>
        {actionError && <ErrorNotice>{actionError}</ErrorNotice>}
        {created && (
          <div className="party-feedback">
            <p role="status">Your room is scheduled.</p>
            <button type="button" className={button} onClick={async () => {
              const url = `${location.origin}/party/${created.roomId}`;
              try {
                if (navigator.share) await navigator.share({ title: created.title, url });
                else { await navigator.clipboard.writeText(url); setFeedback('Invite link copied.'); }
              } catch (failure) { if (failure.name !== 'AbortError') setFeedback(url); }
            }}>Share invite</button>
          </div>
        )}
        {feedback && <p className="party-feedback" role="status">{feedback}</p>}
      </section>
      <section className="party-card" aria-labelledby="party-list-title">
        <h2 id="party-list-title">Your scheduled rooms</h2>
        {error && <><ErrorNotice>{error}</ErrorNotice><button type="button" className={button} onClick={retry}>Try again</button></>}
        {data?.parties.length > 0 && <PartyList parties={data.parties} />}
        {data && !data.parties.length && <p className="party-empty">No rooms scheduled yet.</p>}
        {!data && !error && <p role="status">Loading scheduled rooms…</p>}
      </section>
    </div>
  </>;
}

export default function ScheduledParties({ roomId }) {
  return <main className="party-page">
    <div className="party-shell">
      <nav className="party-nav" aria-label="Scheduled rooms navigation">
        <a className="party-brand" href="/"><Radio size={20} aria-hidden="true" /> Duet</a>
        <a className="party-button" href={roomId ? '/scheduled' : '/'}>
          <ArrowLeft size={16} aria-hidden="true" /> {roomId ? 'Scheduled rooms' : 'Back to Duet'}
        </a>
      </nav>
      {roomId ? <PartyInvite roomId={roomId} /> : <PartyPlanner />}
    </div>
  </main>;
}
