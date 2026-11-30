import React, { useEffect, useState } from 'react';
import { partyLocalTime, partyPushSubscription, requestParties } from '../services/partyClient';

const button = 'inline-flex min-h-12 items-center rounded-xl border border-green-200 px-4 font-bold text-green-900 disabled:opacity-50';
const input = 'block min-h-12 w-full rounded-xl border border-green-200 px-3';

function useParties(roomId) {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    const refresh = () => requestParties(roomId ? `/${roomId}` : '', { signal: controller.signal })
      .then((result) => { setData(result); setError(''); })
      .catch((failure) => { if (!controller.signal.aborted) setError(failure.message); });
    refresh();
    const interval = setInterval(refresh, roomId ? 10000 : 30000);
    return () => { clearInterval(interval); controller.abort(); };
  }, [roomId]);
  return { data, error, setData };
}

function PartyList({ parties, limit }) {
  return <ul className="space-y-3">
    {(limit ? parties.slice(0, limit) : parties).map((party) => (
      <li key={party.roomId}>
        <a className="flex min-h-12 flex-col justify-center text-inherit" href={`/party/${party.roomId}`}>
          <strong>{party.title}</strong><span>{partyLocalTime(party.startsAt)}</span>
        </a>
        {party.reminder && <p role="status">{party.reminder}</p>}
      </li>
    ))}
  </ul>;
}

export function ComingUp() {
  const { data } = useParties();
  const upcoming = data?.parties.filter((party) => Date.parse(party.startsAt) > Date.now() - 900000) ?? [];
  return <section className="home-shell home-upcoming" aria-label="Coming Up">
    <h2 className="text-2xl font-bold">Coming Up</h2>
    <a className="inline-flex min-h-12 items-center font-bold" href="/scheduled">Scheduled rooms</a>
    {upcoming.length > 0
      ? <PartyList parties={upcoming} limit={3} />
      : data && <p className="home-upcoming-empty">No upcoming rooms yet. <a href="/scheduled">Schedule one</a>.</p>}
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
  const { data, error, setData } = useParties(roomId);
  const [feedback, setFeedback] = useState('');
  const [working, setWorking] = useState(false);
  const party = data?.party;
  if (!party) return error ? <p role="alert">{error}</p> : <p role="status">Opening your party invite…</p>;
  const canJoin = party.joinOpen || Date.parse(party.startsAt) <= Date.now();
  return <>
    <h1 className="text-3xl font-bold text-green-900">{party.title}</h1>
    <p>{partyLocalTime(party.startsAt)}</p>
    {party.note && <p>{party.note}</p>}
    {party.reminder && <p role="status">{party.reminder}</p>}
    <div className="flex flex-wrap gap-2">
      <button type="button" className={button} disabled={!canJoin} onClick={() => joinParty(roomId)}>Join room</button>
      <button type="button" className={button} onClick={() => saveCalendar(party)}>Add to calendar</button>
      {!canJoin && <button type="button" className={button} disabled={working || party.reminded} onClick={async () => {
        setWorking(true);
        try {
          const subscription = await partyPushSubscription(data.pushPublicKey).catch(() => null);
          await requestParties(`/${roomId}/remind`, { method: 'POST', data: { subscription } });
          setData({ ...data, party: { ...party, reminded: true } });
          setFeedback(subscription ? 'Reminder set.' : 'You’ll see reminders in Duet.');
        } catch (failure) { setFeedback(failure.message); }
        finally { setWorking(false); }
      }}>{party.reminded ? 'Reminder set' : 'Remind me'}</button>}
    </div>
    {feedback && <p role="status">{feedback}</p>}
  </>;
}

function PartyPlanner() {
  const { data, error, setData } = useParties();
  const [created, setCreated] = useState(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  async function plan(event) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    setBusy(true);
    setFeedback('');
    try {
      const startsAt = new Date(`${form.get('date')}T${form.get('time')}`).toISOString();
      const result = await requestParties('', { method: 'POST', data: { title: form.get('title'), note: form.get('note'), startsAt } });
      localStorage.setItem(`duet_party_host_${result.party.roomId}`, result.sessionToken);
      setCreated(result.party);
      setData({ parties: [...(data?.parties ?? []), result.party] });
    } catch (failure) { setFeedback(failure.message); }
    finally { setBusy(false); }
  }
  return <>
    <h1 className="text-3xl font-bold text-green-900">Scheduled rooms</h1>
    <form className="space-y-3" onSubmit={plan}>
      <h2 className="text-xl font-bold">Plan a Party</h2>
      <label className="block">Room name<input className={input} name="title" maxLength={70} required /></label>
      <div className="grid grid-cols-2 gap-3">
        <label>Date<input className={input} name="date" type="date" required /></label>
        <label>Time<input className={input} name="time" type="time" required /></label>
      </div>
      <label className="block">Note (optional)<textarea className={input} name="note" maxLength={280} /></label>
      <button className={button} disabled={busy}>Plan party</button>
    </form>
    {created && <button type="button" className={button} onClick={async () => {
      const url = `${location.origin}/party/${created.roomId}`;
      try {
        if (navigator.share) await navigator.share({ title: created.title, url });
        else { await navigator.clipboard.writeText(url); setFeedback('Invite link copied.'); }
      } catch (failure) { if (failure.name !== 'AbortError') setFeedback(url); }
    }}>Share invite</button>}
    {feedback && <p role="status">{feedback}</p>}
    {error && <p role="alert">{error}</p>}
    {data && <PartyList parties={data.parties} />}
  </>;
}

export default function ScheduledParties({ roomId }) {
  return <main className="duet-library">
    <div className="duet-library-inner space-y-5">
      <a className="inline-flex min-h-12 items-center text-green-800" href={roomId ? '/scheduled' : '/'}>
        {roomId ? 'Scheduled rooms' : 'Back to Duet'}
      </a>
      {roomId ? <PartyInvite roomId={roomId} /> : <PartyPlanner />}
    </div>
  </main>;
}
