import React, { useEffect, useRef, useState } from 'react';
import { Settings, X } from 'lucide-react';
import { accountClient, requestAccount, saveAccountProfile } from '../services/accountClient';
import { useCommunityData, useCommunitySession } from '../services/communityClient';
import { CommunityAvatar, FollowControl, Posts, profilePath, ShareControl } from './CommunityPage';
import ListenerProfile from './ListenerProfile';
import { saveListenerProfile } from '../utils/listenerProfile';
import './Community.css';

const tabs = [['posts', 'Posts'], ['rooms', 'Rooms hosted'], ['about', 'About']];
const when = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' });

function PeopleDialog({ handle, kind, token, close }) {
  const dialog = useRef(null);
  const result = useCommunityData('/profiles/' + encodeURIComponent(handle) + '/' + kind, token);
  useEffect(() => { dialog.current?.showModal(); }, []);
  return <dialog ref={dialog} className="social-dialog" aria-labelledby="people-title" onClose={close}>
    <header><h2 id="people-title">{kind === 'followers' ? 'Followers' : 'Following'}</h2>
      <button type="button" aria-label="Close list" onClick={() => dialog.current.close()}><X size={18} aria-hidden="true" /></button></header>
    {result.error ? <p role="alert">{result.error} <button type="button" onClick={result.refresh}>Retry</button></p>
      : !result.data ? <p role="status">Loading listeners…</p>
        : result.data.profiles.length ? <ul>{result.data.profiles.map((profile) => <li key={profile.handle}>
          <a className="social-person" href={profilePath(profile.handle)}><CommunityAvatar profile={profile} />
          <span><strong>{profile.name}</strong><small>@{profile.handle}</small></span></a>
        </li>)}</ul> : <p>{kind === 'followers' ? 'No followers yet.' : 'This listener hasn’t followed anyone yet.'}</p>}
  </dialog>;
}

function ProfileContent({ handle, viewer, token, onListen }) {
  const [tab, setTab] = useState('posts');
  const [showPeople, setShowPeople] = useState(null);
  const path = '/profiles/' + encodeURIComponent(handle);
  const resource = useCommunityData(path, token);
  const posts = useCommunityData(tab === 'posts' ? '/posts?author=' + encodeURIComponent(handle) : null, token);
  const hosted = useCommunityData(tab === 'rooms' ? path + '/rooms' : null, token);
  const profile = resource.data?.profile;
  const own = viewer?.handle === handle;
  if (resource.error) return <main className="social-page"><h1>Profile</h1><p role="alert">{resource.error} <button type="button" onClick={resource.refresh}>Try again</button></p></main>;
  if (!profile) return <main className="social-page"><p role="status">Loading profile…</p></main>;

  return <main className="social-page">
    <section className="social-card social-profile" aria-labelledby="listener-profile-title">
      <div className="social-profile-info">
        <CommunityAvatar profile={profile} />
        <div><h1 id="listener-profile-title">{profile.name}</h1><p className="social-muted">@{profile.handle}</p></div>
        {own && <a href="/settings" className="studio-app-button social-settings-gear" aria-label="Settings" title="Settings"><Settings size={18} aria-hidden="true" /></a>}
      </div>
      {profile.bio && <p className="social-bio">{profile.bio}</p>}
      {profile.genres.length > 0 && <ul className="social-genres" aria-label="Favourite genres">{profile.genres.map((genre) => <li key={genre}>{genre}</li>)}</ul>}
      <div className="social-profile-actions">
        {own ? <a className="studio-app-button" data-variant="primary" href="/settings/profile">Edit profile</a>
          : <>
            <FollowControl subject={profile} viewer={viewer} token={token} onChange={(state) => resource.update(({ profile: current }) => ({
              profile: { ...current, ...state, counts: { ...current.counts,
                followers: current.counts.followers + Number(state.following) - Number(current.following) } },
            }))} />
            <button type="button" disabled aria-describedby="message-reason">Message</button>
            <ShareControl path={profilePath(handle)} label="Share profile" />
          </>}
      </div>
      {!own && <p className="social-muted" id="message-reason">Follow to message. Messaging arrives in Phase 2.</p>}
      <div className="social-stats" aria-label="Profile statistics">
        <button type="button" onClick={() => setTab('posts')}><strong>{profile.counts.posts}</strong> Posts</button>
        <button type="button" onClick={() => setShowPeople('followers')}><strong>{profile.counts.followers}</strong> Followers</button>
        <button type="button" onClick={() => setShowPeople('following')}><strong>{profile.counts.following}</strong> Following</button>
      </div>
    </section>
    <nav className="social-tabs" aria-label="Profile sections">
      {tabs.map(([value, label]) => <button type="button" key={value} aria-pressed={tab === value} onClick={() => setTab(value)}>{label}</button>)}
    </nav>
    {tab === 'posts' && <Posts resource={posts} viewer={viewer} token={token} onListen={onListen}
      showFollow={false} empty={<p className="social-empty">No posts yet.</p>} />}
    {tab === 'rooms' && <section className="social-empty" aria-label="Rooms hosted">
      {hosted.error ? <p role="alert">{hosted.error} <button type="button" onClick={hosted.refresh}>Retry</button></p>
        : !hosted.data ? <p role="status">Loading rooms…</p> : hosted.data.rooms.length ? <ul className="social-hosted">
          {hosted.data.rooms.map((room, index) => <li key={room.createdAt + index}>
            <strong>{room.name}</strong><time dateTime={room.createdAt}>{when.format(new Date(room.createdAt))}</time>
            {room.code && <a className="studio-app-button" href={'/room/' + encodeURIComponent(room.code)}>Join room</a>}
          </li>)}</ul>
        : <p>{own ? 'You haven’t hosted a room yet.' : 'No public rooms are live right now.'}</p>}
    </section>}
    {tab === 'about' && <section className="social-empty" aria-label="About">
      <h2>About {profile.name}</h2>
      <p>{profile.bio || 'No bio yet.'}</p>
      {profile.genres.length > 0 && <p>Favourite genres: {profile.genres.join(', ')}</p>}
    </section>}
    {showPeople && <PeopleDialog handle={handle} kind={showPeople} token={token} close={() => setShowPeople(null)} />}
  </main>;
}

export default function CommunityProfile({ handle, edit, onListen, fallback }) {
  const session = useCommunitySession();
  const token = session?.access_token;
  const account = useCommunityData(token ? '/me' : null, token);
  const [editable, setEditable] = useState(null);
  const [editError, setEditError] = useState('');
  const [signingOut, setSigningOut] = useState(false);
  const profile = account.data?.profile;
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!edit || !token) return;
    const controller = new AbortController();
    setEditError('');
    requestAccount(token, 'profile', { signal: controller.signal }).then((data) => {
      if (!controller.signal.aborted) setEditable({ ...data, token });
    }).catch((error) => { if (!controller.signal.aborted) setEditError(error.message); });
    return () => controller.abort();
  }, [edit, token, attempt]);

  if (!handle && session === null) {
    if (!edit) return fallback;
    return <main className="social-page"><h1>Edit profile</h1><section className="social-card social-edit">
      <p className="social-muted">Your guest profile stays on this device.</p>
      <ListenerProfile social saveOnDevice={false} onCancel={() => window.location.assign('/profile')}
        onSave={(next) => { saveListenerProfile(next); window.location.assign('/profile'); }} />
    </section></main>;
  }
  if (session === undefined || (token && !account.data && !account.error)) return <main className="social-page"><p role="status">Loading your profile…</p></main>;
  if (account.error && !handle) return <main className="social-page"><h1>Profile</h1><p role="alert">{account.error} <button type="button" onClick={account.refresh}>Retry</button></p></main>;
  if (edit) {
    const available = editable?.token === token;
    return <main className="social-page"><div className="social-page-header"><h1>Edit profile</h1></div>
      {available ? <section className="social-card social-edit">
        <ListenerProfile key={session.user.id} social saveOnDevice={false} canUpload={editable.canUpload}
          initial={profile || { name: session.user.user_metadata?.display_name || 'Listener', color: 'green' }}
          onCancel={() => window.location.assign('/profile')}
          onSave={async (next, picture) => {
            const result = await saveAccountProfile(token, next, picture);
            window.location.assign('/profile');
            return result.profile;
          }} />
      </section> : editError ? <p role="alert">{editError} <button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry</button></p>
        : <p role="status">Loading profile settings…</p>}
      {available && <div className="social-signout">
        <button type="button" data-tone="danger" disabled={signingOut} onClick={async () => {
          setSigningOut(true);
          setEditError('');
          try {
            const { auth } = await accountClient();
            const { error } = await auth.signOut({ scope: 'local' });
            if (error) throw error;
            window.location.assign('/studio');
          } catch (error) { setEditError(error.message); setSigningOut(false); }
        }}>{signingOut ? 'Signing out…' : 'Sign out'}</button>
        {editError && <p role="alert">{editError}</p>}
      </div>}
    </main>;
  }
  if (!handle && !profile) return fallback;
  return <ProfileContent handle={handle || profile.handle} viewer={profile} token={token} onListen={onListen} />;
}
