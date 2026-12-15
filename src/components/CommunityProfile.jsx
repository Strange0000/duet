import { useFeature } from '../services/features';
import React, { useEffect, useRef, useState } from 'react';
import { Disc3, MessageCircle, Settings, X } from 'lucide-react';
import { accountClient, accountsAvailable, requestAccount, saveAccountProfile } from '../services/accountClient';
import { communityPhoto, useCommunityData, useCommunitySession } from '../services/communityClient';
import { CommunityAvatar, FollowControl, Posts, postLink, profilePath, ShareControl } from './CommunityPage';
import ListenerProfile from './ListenerProfile';
import { loadListenerProfile, saveListenerProfile } from '../utils/listenerProfile';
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
          <span><strong>{profile.name}</strong><small>@{profile.username || profile.handle}</small></span></a>
        </li>)}</ul> : <p>{kind === 'followers' ? 'No followers yet.' : 'This listener hasn’t followed anyone yet.'}</p>}
  </dialog>;
}

function ProfileContent({ handle, viewer, token, onListen }) {
  const feed = useFeature('community');
  const friends = useFeature('friends');
  const messages = useFeature('messages');
  const memories = useFeature('dedications');
  const [selected, setTab] = useState('posts');
  const tab = !feed && ['posts', 'saved'].includes(selected) ? 'rooms' : selected;
  const [layout, setLayout] = useState('grid');
  const [showPeople, setShowPeople] = useState(null);
  const path = '/profiles/' + encodeURIComponent(handle);
  const own = viewer?.handle === handle;
  const ownSummary = own && viewer.counts ? viewer : null;
  const resource = useCommunityData(ownSummary ? null : path, token);
  const posts = useCommunityData(tab === 'posts' ? '/posts?author=' + encodeURIComponent(handle) : null, token);
  const [savedPages, setSavedPages] = useState(['']);
  const saved = useCommunityData(own && tab === 'saved' ? '/saved' + savedPages.at(-1) : null, token);
  const hosted = useCommunityData(tab === 'rooms' ? path + '/rooms' : null, token);
  const profile = ownSummary ?? resource.data?.profile;
  if (resource.error) return <main className="social-page"><h1>Profile</h1><p role="alert">{resource.error} <button type="button" onClick={resource.refresh}>Try again</button></p></main>;
  if (!profile) return <main className="social-page"><p role="status">Loading profile…</p></main>;

  return <main className="social-page">
    <section className="social-card social-profile" aria-labelledby="listener-profile-title">
      <div className="social-profile-info">
        <CommunityAvatar profile={profile} />
        <div><h1 id="listener-profile-title">{profile.name}</h1><p className="social-muted">@{profile.username || profile.handle}</p></div>
        {own && <a href="/settings" className="studio-app-button social-settings-gear" aria-label="Settings" title="Settings"><Settings size={18} aria-hidden="true" /></a>}
      </div>
      {profile.bio && <p className="social-bio">{profile.bio}</p>}
      {profile.genres.length > 0 && <ul className="social-genres" aria-label="Favourite genres">{profile.genres.map((genre) => <li key={genre}>{genre}</li>)}</ul>}
      <div className="social-profile-actions">
        {own ? <><a className="studio-app-button" data-variant="primary" href="/settings/profile">Edit profile</a><ShareControl path={profilePath(handle)} label="Share profile" /></>
          : <>
            {friends && viewer && <a className="studio-app-button" href={'/friends?with=' + encodeURIComponent(handle)}>Compare music</a>}
            <FollowControl subject={profile} viewer={viewer} token={token} onChange={(state) => resource.update(({ profile: current }) => ({
              profile: { ...current, ...state, counts: { ...current.counts,
                followers: current.counts.followers + Number(state.following) - Number(current.following) } },
            }))} />
            {messages && (profile.following ? <a className="studio-app-button" href={'/messages?to=' + encodeURIComponent(handle)}><MessageCircle size={16} aria-hidden="true" /> Message</a>
              : <button type="button" disabled aria-describedby="message-reason">Message</button>)}
            <ShareControl path={profilePath(handle)} label="Share profile" />
          </>}
      </div>
      {messages && !own && !profile.following && <p className="social-muted" id="message-reason">Follow this listener to start a conversation.</p>}
      <div className="social-stats" aria-label="Profile statistics">
        {feed && <button type="button" onClick={() => setTab('posts')}><strong>{profile.counts.posts}</strong> Posts</button>}
        <button type="button" onClick={() => setShowPeople('followers')}><strong>{profile.counts.followers}</strong> Followers</button>
        <button type="button" onClick={() => setShowPeople('following')}><strong>{profile.counts.following}</strong> Following</button>
      </div>
    </section>
    <nav className="social-tabs" aria-label="Profile sections">
      {(own ? [...tabs, ['saved', 'Saved']] : tabs).filter(([key]) => feed || !['posts', 'saved'].includes(key)).map(([value, label]) => <button type="button" key={value} aria-pressed={tab === value} onClick={() => setTab(value)}>{label}</button>)}
    </nav>
    {own && tab === 'saved' && <section aria-label="Saved posts">
      {friends && memories && <a className="studio-app-button" href="/friends?view=saved">Song memories</a>}
      <Posts resource={saved} token={token} viewer={viewer} onListen={onListen} savedOnly
        empty={<p className="social-empty">Save a post from the feed to find it here. Only you can see this list.</p>} />
      {savedPages.length > 1 && <button type="button" onClick={() => setSavedPages(pages => pages.slice(0, -1))}>Previous saved posts</button>}
      {saved.data?.next && <button type="button" onClick={() => setSavedPages(pages => [...pages, '?' + new URLSearchParams(saved.data.next)])}>More saved posts</button>}
    </section>}
    {tab === 'posts' && <>
      {Boolean(posts.data?.posts.length) && <div className="social-profile-layout" aria-label="Post layout" role="group">
        <button type="button" aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}>Grid</button>
        <button type="button" aria-pressed={layout === 'feed'} onClick={() => setLayout('feed')}>Feed</button>
      </div>}
      {layout === 'grid' && posts.data?.posts.length ? <ul className="social-profile-grid" aria-label="Posts">
        {posts.data.posts.map(({ id, text, song, hasPhoto, hasVideo }) => <li key={id}>
          <a href={postLink(id)} aria-label={text || song?.title || (hasVideo ? 'Video post' : 'Photo post')}>
            {hasVideo ? <span className="profile-video-tile"><video muted playsInline preload="metadata" src={communityPhoto(id)} />Video</span> : hasPhoto ? <img src={communityPhoto(id)} alt="" loading="lazy" /> : <>
              <Disc3 size={24} aria-hidden="true" /><span>{song?.title || text}</span>
            </>}
          </a>
        </li>)}
      </ul> : <Posts resource={posts} viewer={viewer} token={token} onListen={onListen}
        showFollow={false} empty={<div className="social-empty"><p>No posts yet.</p>
          {own && <a className="studio-app-button" href="/community">Create a post</a>}</div>} />}
    </>}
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

function GuestProfile({ unavailable }) {
  const guest = loadListenerProfile();
  return <main className="social-page">
    <header className="social-page-header"><h1>Profile</h1></header>
    <section className="social-card social-profile">
      <div className="social-profile-info"><CommunityAvatar profile={guest} />
        <div><strong>{guest?.name || 'Guest listener'}</strong><p className="social-muted">Saved on this device</p></div>
      </div>
      <p className="social-profile-summary">Choose the name and picture people see when you join a room.</p>
      <div className="social-profile-actions"><a className="studio-app-button" href="/settings/profile">Edit guest profile</a></div>
    </section>
    <section className="social-empty social-profile-account">
      <h2>Make a Community profile</h2>
      <p>Keep your profile across devices, publish posts, and connect with other listeners.</p>
      {unavailable ? <p>Account sign-in is unavailable right now.</p> : <div className="social-profile-actions">
        <a className="studio-app-button" data-variant="primary" href="/sign-up">Create an account</a>
        <a className="studio-app-button" href="/sign-in">Sign in</a>
      </div>}
    </section>
  </main>;
}

export default function CommunityProfile({ handle, edit, onListen }) {
  const session = useCommunitySession();
  const token = session?.access_token;
  const account = useCommunityData(token && !edit ? '/me' : null, token);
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
    if (!edit) return <GuestProfile unavailable={!accountsAvailable} />;
    return <main className="social-page profile-editor-page"><h1>Edit profile</h1><section className="social-card social-edit">
      <p className="social-muted">Your guest profile stays on this device.</p>
      <ListenerProfile editor saveOnDevice={false} onCancel={() => window.location.assign('/profile')}
        onSave={(next) => { saveListenerProfile(next); window.location.assign('/profile'); }} />
    </section></main>;
  }
  if (session === undefined || (token && !edit && !account.data && !account.error)) return <main className="social-page"><p role="status">Loading your profile…</p></main>;
  if (account.error && !handle) return <main className="social-page"><h1>Profile</h1><div className="social-empty social-profile-account"><p role="alert">{account.error}</p><button type="button" onClick={account.refresh}>Retry</button><a className="studio-app-button" href="/settings/profile">Edit profile</a></div></main>;
  if (edit) {
    const available = Boolean(editable && editable.token === token);
    return <main className="social-page profile-editor-page"><div className="social-page-header"><div><h1>Edit profile</h1>
      <p className="social-muted">Preview what other listeners see in rooms and on your profile.</p></div></div>
      {available ? <section className="social-card social-edit">
        <ListenerProfile key={session.user.id} social saveOnDevice={false} canUpload={editable.canUpload}
          initial={editable.profile || { name: session.user.user_metadata?.display_name || session.user.user_metadata?.full_name || '', color: 'green' }}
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
            window.location.replace('/');
          } catch (error) { setEditError(error.message); setSigningOut(false); }
        }}>{signingOut ? 'Signing out…' : 'Sign out'}</button>
        {editError && <p role="alert">{editError}</p>}
      </div>}
    </main>;
  }
  if (!handle && !profile) return <main className="social-page">
    <h1>Set up your profile</h1>
    <section className="social-empty social-profile-account">
      <p>Add a name, profile picture, and bio before you publish a post or message another listener.</p>
      <a className="studio-app-button" data-variant="primary" href="/settings/profile">Set up profile</a>
    </section>
  </main>;
  return <ProfileContent handle={handle || profile.handle} viewer={profile} token={token} onListen={onListen} />;
}
