import { useFeature } from '../services/features';
import React, { useEffect, useRef, useState } from 'react';
import { Bookmark, CalendarDays, Clock, Disc3, Headphones, MessageCircle, Plus, Radio, Settings, Share2, Sparkles, Trash2, UsersRound, X } from 'lucide-react';
import { isAndroidApp } from '../utils/androidApp';
import { accountClient, accountsAvailable, requestAccount, saveAccountProfile } from '../services/accountClient';
import { communityPhoto, communityRequest, shareCommunityPath, useCommunityData, useCommunitySession, useCommunitySessionLoad } from '../services/communityClient';
import { LoadMore, mergePage } from './LoadMore';
import { CommunityAvatar, FollowControl, MorePosts, Posts, postLink, profilePath, ShareControl } from './CommunityPage';
import ListenerProfile, { ListenerAvatar } from './ListenerProfile';
import { loadLocalCollection, loadListenerProfile, saveLocalCollection, saveListenerProfile } from '../utils/listenerProfile';
import { displayHandle } from './CommunityIdentity';
import { triggerNativeHaptic } from '../services/nativePlatform';
import './Community.css';
import './DuetProfile.css';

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
          <span><strong>{profile.name}</strong>{displayHandle(profile) && <small>{displayHandle(profile)}</small>}</span></a>
        </li>)}</ul> : <p>{kind === 'followers' ? 'No followers yet.' : 'This listener hasn’t followed anyone yet.'}</p>}
    {result.data?.hasMore && <LoadMore hasMore label={'Load more ' + kind} onLoad={async () => {
      const offset = result.data.profiles.length;
      const page = await communityRequest('/profiles/' + encodeURIComponent(handle) + '/' + kind
        + '?offset=' + offset + '&limit=100', token);
      result.update((previous) => ({
        profiles: mergePage(previous.profiles, page.profiles, (profile) => profile.handle),
        hasMore: page.hasMore,
      }));
    }} />}
  </dialog>;
}

// --- Duet-native Android profile helpers ---
// Replaces the Instagram-clone header, story ring, highlights row, and
// duplicate drawer/create sheets with calm music-first UI.
function DuetShortcuts() {
  return <nav className="duet-profile-shortcuts" aria-label="Your listening">
    <a href="/history" onClick={triggerNativeHaptic}><Clock size={18} aria-hidden="true" />History</a>
    <a href="/recap" onClick={triggerNativeHaptic}><Sparkles size={18} aria-hidden="true" />Recap</a>
    <a href="/scheduled" onClick={triggerNativeHaptic}><CalendarDays size={18} aria-hidden="true" />Scheduled</a>
  </nav>;
}

function DuetEmptyState({ icon: Icon, title, body, ctaHref, ctaLabel, onCta }) {
  return <div className="duet-profile-empty">
    <span className="duet-profile-empty-icon" aria-hidden="true"><Icon size={24} /></span>
    <h3>{title}</h3>
    <p>{body}</p>
    {ctaHref && <a className="duet-profile-empty-cta" href={ctaHref}>{ctaLabel}</a>}
    {onCta && <button type="button" className="duet-profile-empty-cta" onClick={onCta}>{ctaLabel}</button>}
  </div>;
}

function ProfileContent({ handle, viewer, token, onListen }) {
  const feed = useFeature('community');
  const friends = useFeature('friends');
  const messages = useFeature('messages');
  const memories = useFeature('dedications');
  const androidProfile = isAndroidApp();
  const [selected, setTab] = useState(() => {
    const param = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('tab');
    const allowed = androidProfile ? ['rooms', 'posts', 'saved'] : ['posts', 'rooms', 'about', 'saved'];
    if (allowed.includes(param)) return param;
    return androidProfile ? 'rooms' : 'posts';
  });
  const [layout, setLayout] = useState('grid');
  const [showPeople, setShowPeople] = useState(null);
  const path = '/profiles/' + encodeURIComponent(handle);
  const own = viewer?.handle === handle;
  const tab = selected === 'saved' && !own ? (androidProfile ? 'rooms' : 'posts')
    : !feed && ['posts', 'saved'].includes(selected) ? 'rooms' : selected;
  const ownSummary = own && viewer.counts ? viewer : null;
  const resource = useCommunityData(ownSummary ? null : path, token);
  const posts = useCommunityData(tab === 'posts' ? '/posts?author=' + encodeURIComponent(handle) + '&pageSize=50' : null, token);
  const [savedPages, setSavedPages] = useState(['']);
  const saved = useCommunityData(own && tab === 'saved' ? '/saved' + savedPages.at(-1) : null, token);
  const hosted = useCommunityData(tab === 'rooms' ? path + '/rooms' : null, token);
  const profile = ownSummary ?? resource.data?.profile;
  if (resource.error) return <main className="social-page"><h1>Profile</h1><p role="alert">{resource.error} <button type="button" onClick={resource.refresh}>Try again</button></p></main>;
  if (!profile) return <main className="social-page"><p role="status">Loading profile…</p></main>;

  const handleDisplay = displayHandle(profile);
  const profileActions = own ? <><a className="studio-app-button" data-variant="primary" href="/settings/profile">Edit profile</a><ShareControl path={profilePath(handle)} label="Share profile" /></>
    : <>
      {friends && viewer && <a className="studio-app-button" href={'/friends?with=' + encodeURIComponent(handle)}>Compare music</a>}
      <FollowControl subject={profile} viewer={viewer} token={token} onChange={(state) => resource.update(({ profile: current }) => ({
        profile: { ...current, ...state, counts: { ...current.counts,
          followers: current.counts.followers + Number(state.following) - Number(current.following) } },
      }))} />
      {messages && (profile.following ? <a className="studio-app-button" href={'/messages?to=' + encodeURIComponent(handle)}><MessageCircle size={16} aria-hidden="true" /> Message</a>
        : <button type="button" disabled aria-describedby="message-reason">Message</button>)}
      <ShareControl path={profilePath(handle)} label="Share profile" />
    </>;

  const profileStats = <>
    {feed && <button type="button" onClick={() => setTab('posts')}><strong>{profile.counts.posts}</strong><span>Posts</span></button>}
    <button type="button" onClick={() => setShowPeople('followers')}><strong>{profile.counts.followers}</strong><span>Followers</span></button>
    <button type="button" onClick={() => setShowPeople('following')}><strong>{profile.counts.following}</strong><span>Following</span></button>
  </>;

  if (androidProfile) {
    const androidTabs = (own
      ? [['rooms', 'Rooms', Radio], ['posts', 'Moments', Disc3], ['saved', 'Saved', Bookmark]]
      : [['rooms', 'Rooms', Radio], ['posts', 'Moments', Disc3]]
    ).filter(([key]) => feed || !['posts', 'saved'].includes(key));

    return (
      <main className="social-page duet-profile duet-android-profile" data-profile-kind={own ? 'own' : 'other'}>
        <header className="duet-profile-bar">
          <p className="duet-profile-bar-label">{own ? 'Profile' : (handleDisplay || profile.name)}</p>
          <span className="duet-profile-bar-actions">
            {!own && friends && viewer && (
              <a className="duet-profile-icon-btn" href={'/friends?with=' + encodeURIComponent(handle)}
                aria-label="Compare music" onClick={triggerNativeHaptic}>
                <UsersRound size={18} aria-hidden="true" />
              </a>
            )}
            {!own && (
              <button type="button" className="duet-profile-icon-btn" aria-label="Share profile"
                onClick={async () => { triggerNativeHaptic(); await shareCommunityPath(profilePath(handle)); }}>
                <Share2 size={18} aria-hidden="true" />
              </button>
            )}
            {own && (
              <a className="duet-profile-icon-btn" href="/settings" aria-label="Settings" onClick={triggerNativeHaptic}>
                <Settings size={18} aria-hidden="true" />
              </a>
            )}
          </span>
        </header>

        <section className="duet-profile-hero" aria-labelledby="listener-profile-title">
          <div className="duet-profile-avatar">
            <CommunityAvatar profile={profile} />
          </div>
          <div className="duet-profile-identity">
            <h1 id="listener-profile-title" className="duet-profile-name">{profile.name}</h1>
            {handleDisplay && <p className="duet-profile-handle">{handleDisplay}</p>}
          </div>
          {profile.bio && <p className="duet-profile-bio">{profile.bio}</p>}
          {profile.genres.length > 0 && (
            <ul className="duet-profile-genres" aria-label="Favourite genres">
              {profile.genres.map((genre) => <li key={genre}>{genre}</li>)}
            </ul>
          )}

          <div className="duet-profile-stats" aria-label="Profile statistics">
            <button type="button" onClick={() => setShowPeople('followers')}>
              <strong>{profile.counts.followers}</strong><span>Followers</span>
            </button>
            <button type="button" onClick={() => setShowPeople('following')}>
              <strong>{profile.counts.following}</strong><span>Following</span>
            </button>
            {feed && (
              <button type="button" onClick={() => setTab('posts')}>
                <strong>{profile.counts.posts}</strong><span>Moments</span>
              </button>
            )}
          </div>

          <div className="duet-profile-actions">
            {own ? (
              <>
                <a className="duet-profile-btn duet-profile-btn-primary" href="/settings/profile" onClick={triggerNativeHaptic}>Edit profile</a>
                <ShareControl path={profilePath(handle)} label="Share" />
              </>
            ) : (
              <>
                <FollowControl subject={profile} viewer={viewer} token={token} onChange={(state) => resource.update(({ profile: current }) => ({
                  profile: { ...current, ...state, counts: { ...current.counts,
                    followers: current.counts.followers + Number(state.following) - Number(current.following) } },
                }))} />
                {messages && (profile.following
                  ? <a className="duet-profile-btn" href={'/messages?to=' + encodeURIComponent(handle)} onClick={triggerNativeHaptic}><MessageCircle size={16} aria-hidden="true" /> Message</a>
                  : <button type="button" className="duet-profile-btn" disabled aria-describedby="message-reason"><MessageCircle size={16} aria-hidden="true" /> Message</button>)}
              </>
            )}
          </div>
          {messages && !own && !profile.following && (
            <p className="duet-profile-note" id="message-reason">Follow this listener to send a message.</p>
          )}
        </section>

        {own && <DuetShortcuts />}

        <nav className="duet-profile-tabs" aria-label="Profile sections">
          {androidTabs.map(([value, label, Icon]) => (
            <button type="button" key={value} aria-pressed={tab === value}
              onClick={() => { triggerNativeHaptic(); setTab(value); }}>
              <Icon size={16} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        {tab === 'rooms' && (
          <section className="duet-profile-section" aria-label="Rooms hosted">
            {hosted.error ? (
              <p role="alert">{hosted.error} <button type="button" onClick={hosted.refresh}>Retry</button></p>
            ) : !hosted.data ? (
              <p role="status">Loading rooms…</p>
            ) : hosted.data.rooms?.length ? (
              <ul className="duet-profile-rooms">
                {hosted.data.rooms.map((room, index) => (
                  <li key={room.createdAt + index}>
                    <span className="duet-profile-room-icon" aria-hidden="true"><Radio size={18} /></span>
                    <span className="duet-profile-room-copy">
                      <strong>{room.name}</strong>
                      <time dateTime={room.createdAt}>{when.format(new Date(room.createdAt))}</time>
                    </span>
                    {room.code && <a className="duet-profile-room-join" href={'/room/' + encodeURIComponent(room.code)}>Join</a>}
                  </li>
                ))}
              </ul>
            ) : (
              <DuetEmptyState
                icon={Radio}
                title={own ? 'No rooms hosted yet' : 'No live rooms right now'}
                body={own ? 'Start a synced room and listen together with friends.' : `When ${profile.name} hosts a public room, it will show up here.`}
                ctaHref={own ? '/studio/create' : undefined}
                ctaLabel={own ? 'Start a room' : undefined}
              />
            )}
            {hosted.data?.hasMore && (
              <LoadMore hasMore label="Load more rooms" onLoad={async () => {
                const offset = hosted.data.rooms.length;
                const page = await communityRequest(path + '/rooms?offset=' + offset + '&limit=50', token);
                hosted.update((previous) => ({ rooms: previous.rooms.concat(page.rooms), hasMore: page.hasMore }));
              }} />
            )}
          </section>
        )}

        {tab === 'posts' && (
          <section className="duet-profile-section" aria-label="Moments">
            {Boolean(posts.data?.posts.length) && (
              <div className="social-profile-layout" aria-label="Post layout" role="group">
                <button type="button" aria-pressed={layout === 'feed'} onClick={() => setLayout('feed')}>Feed</button>
                <button type="button" aria-pressed={layout === 'grid'} onClick={() => setLayout('grid')}>Grid</button>
              </div>
            )}
            {layout === 'grid' && posts.data?.posts.length ? (
              <ul className="social-profile-grid" aria-label="Moments">
                {posts.data.posts.map(({ id, text, song, hasPhoto, hasVideo }) => (
                  <li key={id}>
                    <a href={postLink(id)} aria-label={text || song?.title || (hasVideo ? 'Video post' : 'Photo post')}>
                      {hasVideo ? <span className="profile-video-tile"><video muted playsInline preload="metadata" src={communityPhoto(id)} />Video</span>
                        : hasPhoto ? <img src={communityPhoto(id)} alt="" loading="lazy" />
                        : <><Disc3 size={24} aria-hidden="true" /><span>{song?.title || text}</span></>}
                    </a>
                  </li>
                ))}
              </ul>
            ) : (
              <Posts resource={posts} viewer={viewer} token={token} onListen={onListen} showFollow={false}
                empty={
                  <DuetEmptyState
                    icon={Disc3}
                    title="No moments yet"
                    body={own ? 'Share a song or moment from your listening feed.' : `When ${profile.name} shares a song, it will appear here.`}
                    ctaHref={own ? '/community' : undefined}
                    ctaLabel={own ? 'Share a song' : undefined}
                  />
                } />
            )}
            {posts.data?.hasMore && <MorePosts key={handle} resource={posts} path={'/posts?author=' + encodeURIComponent(handle)} token={token} />}
          </section>
        )}

        {own && tab === 'saved' && (
          <section className="duet-profile-section" aria-label="Saved moments">
            {friends && memories && (
              <a className="duet-profile-btn" href="/friends?view=saved">Song memories</a>
            )}
            <Posts resource={saved} token={token} viewer={viewer} onListen={onListen} savedOnly
              empty={
                <DuetEmptyState
                  icon={Bookmark}
                  title="Nothing saved yet"
                  body="Bookmark songs and moments from the feed to keep them close."
                />
              } />
            {savedPages.length > 1 && <button type="button" className="duet-profile-btn" onClick={() => setSavedPages(pages => pages.slice(0, -1))}>Previous</button>}
            {saved.data?.next && <button type="button" className="duet-profile-btn" onClick={() => setSavedPages(pages => [...pages, '?' + new URLSearchParams(saved.data.next)])}>Load more</button>}
          </section>
        )}

        {showPeople && <PeopleDialog handle={handle} kind={showPeople} token={token} close={() => setShowPeople(null)} />}
      </main>
    );
  }

  return <main className="social-page" data-profile-kind={own ? 'own' : 'other'}>
    <section className="social-card social-profile" aria-labelledby="listener-profile-title">
      <div className="social-profile-info">
        <CommunityAvatar profile={profile} />
        <div><h1 id="listener-profile-title">{profile.name}</h1>{handleDisplay && <p className="social-muted">{handleDisplay}</p>}</div>
        {own && <a href="/settings" className="studio-app-button social-settings-gear" aria-label="Settings" title="Settings"><Settings size={18} aria-hidden="true" /></a>}
      </div>
      {profile.bio && <p className="social-bio">{profile.bio}</p>}
      {profile.genres.length > 0 && <ul className="social-genres" aria-label="Favourite genres">{profile.genres.map((genre) => <li key={genre}>{genre}</li>)}</ul>}
      <div className="social-profile-actions">{profileActions}</div>
      {messages && !own && !profile.following && <p className="social-muted" id="message-reason">Follow this listener to start a conversation.</p>}
      <div className="social-stats" aria-label="Profile statistics">{profileStats}</div>
    </section>
    <nav className="social-tabs" aria-label="Profile sections">
      {(own ? [...tabs, ['saved', 'Saved']] : tabs)
        .filter(([key]) => feed || !['posts', 'saved'].includes(key))
        .map(([value, label]) => <button type="button" key={value} aria-pressed={tab === value}
          onClick={() => setTab(value)}>{label}</button>)}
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
      {posts.data?.hasMore && <MorePosts key={handle} resource={posts}
        path={'/posts?author=' + encodeURIComponent(handle)} token={token} />}
    </>}
    {tab === 'rooms' && <section className="social-empty" aria-label="Rooms hosted">
      {hosted.error ? <p role="alert">{hosted.error} <button type="button" onClick={hosted.refresh}>Retry</button></p>
        : !hosted.data ? <p role="status">Loading rooms…</p> : hosted.data.rooms.length ? <ul className="social-hosted">
          {hosted.data.rooms.map((room, index) => <li key={room.createdAt + index}>
            <strong>{room.name}</strong><time dateTime={room.createdAt}>{when.format(new Date(room.createdAt))}</time>
            {room.code && <a className="studio-app-button" href={'/room/' + encodeURIComponent(room.code)}>Join room</a>}
          </li>)}</ul>
        : <p>{own ? 'You haven’t hosted a room yet.' : 'No public rooms are live right now.'}</p>}
      {hosted.data?.hasMore && <LoadMore hasMore label="Load more rooms" onLoad={async () => {
        const offset = hosted.data.rooms.length;
        const page = await communityRequest(path + '/rooms?offset=' + offset + '&limit=50', token);
        hosted.update((previous) => ({ rooms: previous.rooms.concat(page.rooms), hasMore: page.hasMore }));
      }} />}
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
  const [guest, setGuest] = useState(() => loadListenerProfile());
  const android = isAndroidApp();
  const [activeTab, setActiveTab] = useState(() => {
    if (typeof window === 'undefined') return 'posts';
    const param = new URLSearchParams(window.location.search).get('tab');
    const allowed = android ? ['posts', 'saved'] : ['posts', 'saved', 'drafts'];
    return allowed.includes(param) ? param : 'posts';
  });
  const [posts, setPosts] = useState(() => loadLocalCollection('posts'));
  const [saved, setSaved] = useState(() => loadLocalCollection('saved'));
  const [drafts, setDrafts] = useState(() => loadLocalCollection('drafts'));
  const [composerOpen, setComposerOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [trackTitle, setTrackTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const composerRef = useRef(null);
  const noteRef = useRef(null);
  useEffect(() => {
    if (!composerOpen) return;
    composerRef.current?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
    noteRef.current?.focus?.({ preventScroll: true });
  }, [composerOpen]);

  function persist(kind, next) {
    saveLocalCollection(kind, next);
    if (kind === 'posts') setPosts(next);
    if (kind === 'saved') setSaved(next);
    if (kind === 'drafts') setDrafts(next);
  }

  function addEntry(target) {
    const cleanText = noteText.trim();
    const cleanTrack = trackTitle.trim();
    if (!cleanText && !cleanTrack) return;
    const entry = {
      id: `local-${Date.now()}`,
      text: cleanText,
      track: cleanTrack,
      createdAt: new Date().toISOString(),
    };
    const list = target === 'posts' ? posts : drafts;
    persist(target, [entry, ...list]);
    setNoteText('');
    setTrackTitle('');
    setComposerOpen(false);
    setActiveTab(target);
  }

  function publishDraft(item) {
    persist('drafts', drafts.filter((d) => d.id !== item.id));
    persist('posts', [{ ...item, createdAt: new Date().toISOString() }, ...posts]);
    setActiveTab('posts');
  }

  function toggleSavePost(item) {
    const exists = saved.some((s) => s.id === item.id);
    persist('saved', exists ? saved.filter((s) => s.id !== item.id) : [item, ...saved]);
  }

  function removeItem(kind, id) {
    const list = kind === 'posts' ? posts : kind === 'saved' ? saved : drafts;
    persist(kind, list.filter((item) => item.id !== id));
  }

  const currentItems = activeTab === 'posts' ? posts : activeTab === 'saved' ? saved : drafts;

  if (android) {
    const displayName = guest?.name || 'Guest listener';
    const guestHandle = guest?.username ? `@${guest.username.replace(/^@/, '')}` : null;
    return (
      <main className="social-page duet-profile duet-android-profile guest-profile-page" data-profile-kind="guest">
        <header className="duet-profile-bar">
          <p className="duet-profile-bar-label">Profile</p>
          <span className="duet-profile-bar-actions">
            <a className="duet-profile-icon-btn" href="/settings" aria-label="Settings" onClick={triggerNativeHaptic}>
              <Settings size={18} aria-hidden="true" />
            </a>
          </span>
        </header>

        <section className="duet-profile-hero" aria-labelledby="guest-profile-name">
          <div className="duet-profile-avatar">
            {guest?.avatar ? <ListenerAvatar avatar={guest.avatar} /> : <span>{displayName[0].toUpperCase()}</span>}
          </div>
          <div className="duet-profile-identity">
            <h1 id="guest-profile-name" className="duet-profile-name">{displayName}</h1>
            {guestHandle
              ? <p className="duet-profile-handle">{guestHandle}</p>
              : <span className="duet-profile-badge"><Headphones size={12} aria-hidden="true" /> Guest on this device</span>}
          </div>
          {guest?.bio && <p className="duet-profile-bio">{guest.bio}</p>}
          <p className="duet-profile-guest-copy">
            {unavailable
              ? 'Save your name, photo, and rooms with a Duet account.'
              : 'Sign in to keep your profile, rooms, and messages across devices.'}
          </p>
          <div className="duet-profile-actions">
            <a className="duet-profile-btn duet-profile-btn-primary" href="/sign-up" onClick={triggerNativeHaptic}>Create account</a>
            <a className="duet-profile-btn" href="/sign-in" onClick={triggerNativeHaptic}>Log in</a>
          </div>
          <a className="duet-profile-text-link" href="/settings/profile" onClick={triggerNativeHaptic}>Edit guest profile</a>
        </section>

        <DuetShortcuts />

        <nav className="duet-profile-tabs" aria-label="Profile content">
          {[['posts', 'Song notes', Disc3], ['saved', 'Saved', Bookmark]].map(([value, label, Icon]) => (
            <button type="button" key={value} aria-pressed={activeTab === value}
              onClick={() => { triggerNativeHaptic(); setActiveTab(value); }}>
              <Icon size={16} aria-hidden="true" />
              <span>{label}</span>
            </button>
          ))}
        </nav>

        <section className="duet-profile-section" aria-label={activeTab === 'posts' ? 'Song notes' : 'Saved'}>
          {composerOpen && activeTab === 'posts' && (
            <div className="duet-profile-composer" ref={composerRef}>
              <input
                type="text"
                value={trackTitle}
                maxLength={80}
                placeholder="Song title or artist"
                onChange={(event) => setTrackTitle(event.target.value)}
              />
              <textarea
                ref={noteRef}
                rows={2}
                value={noteText}
                maxLength={240}
                placeholder="Write a quick note about what you’re listening to…"
                onChange={(event) => setNoteText(event.target.value)}
              />
              <div className="duet-profile-composer-actions">
                <button type="button" className="duet-profile-btn" onClick={() => setComposerOpen(false)}>Cancel</button>
                <button type="button" className="duet-profile-btn duet-profile-btn-primary"
                  onClick={() => addEntry('posts')} disabled={!noteText.trim() && !trackTitle.trim()}>
                  Save note
                </button>
              </div>
            </div>
          )}

          {currentItems.length > 0 ? (
            <div className="duet-profile-notes">
              {currentItems.map((item) => {
                const isSaved = saved.some((s) => s.id === item.id);
                return (
                  <article key={item.id} className="duet-profile-note-card">
                    <div className="duet-profile-note-head">
                      <Disc3 size={14} aria-hidden="true" />
                      <time dateTime={item.createdAt}>{when.format(new Date(item.createdAt))}</time>
                    </div>
                    {item.track && <strong className="duet-profile-note-track">{item.track}</strong>}
                    {item.text && <p className="duet-profile-note-text">{item.text}</p>}
                    <div className="duet-profile-note-actions">
                      {activeTab === 'posts' && (
                        <button type="button" onClick={() => toggleSavePost(item)}>
                          <Bookmark size={13} aria-hidden="true" />
                          {isSaved ? 'Saved' : 'Save'}
                        </button>
                      )}
                      {activeTab !== 'saved' && confirmDeleteId === item.id ? (
                        <>
                          <button type="button" onClick={() => setConfirmDeleteId(null)}>Cancel</button>
                          <button type="button" data-tone="danger" onClick={() => { removeItem(activeTab, item.id); setConfirmDeleteId(null); }}>
                            Delete
                          </button>
                        </>
                      ) : (
                        <button type="button" aria-label="Delete item" onClick={() => {
                          if (activeTab === 'saved') removeItem(activeTab, item.id);
                          else setConfirmDeleteId(item.id);
                        }}>
                          <Trash2 size={13} aria-hidden="true" />
                        </button>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          ) : (
            <DuetEmptyState
              icon={activeTab === 'posts' ? Disc3 : Bookmark}
              title={activeTab === 'posts' ? 'No song notes yet' : 'Nothing saved yet'}
              body={activeTab === 'posts'
                ? 'Keep track of tracks and moments you love on this device.'
                : 'Bookmark notes here so you can find them again quickly.'}
              ctaLabel={activeTab === 'posts' ? 'Add a song note' : undefined}
              onCta={activeTab === 'posts' ? () => setComposerOpen(true) : undefined}
            />
          )}
        </section>
      </main>
    );
  }

  return <main className="social-page guest-profile-page" data-profile-kind="guest">
    <section className="social-card social-profile" aria-labelledby="guest-profile-name">
      <div className="social-profile-info">
        <div className="guest-profile-avatar">
          {guest?.avatar ? <ListenerAvatar avatar={guest.avatar} /> : <span>{(guest?.name || 'D')[0].toUpperCase()}</span>}
        </div>
        <div className="social-stats" aria-label="Profile counts">
          <button type="button" onClick={() => setActiveTab('posts')}><strong>{posts.length}</strong><span>{posts.length === 1 ? 'post' : 'posts'}</span></button>
          <button type="button" onClick={() => setActiveTab('saved')}><strong>{saved.length}</strong><span>saved</span></button>
          <button type="button" onClick={() => setActiveTab('drafts')}><strong>{drafts.length}</strong><span>{drafts.length === 1 ? 'draft' : 'drafts'}</span></button>
        </div>
      </div>
      <div>
        <h1 id="guest-profile-name">{guest?.name || 'Duet listener'}</h1>
        {!guest?.username && <p className="social-muted">Add a @username in Edit profile</p>}
        {guest?.bio && <p className="social-bio">{guest.bio}</p>}
      </div>

      <div className="social-profile-actions">
        <a className="ig-btn-primary ig-profile-edit-btn" href="/settings/profile">Edit profile</a>
        <ShareControl path="/" label="Share Duet" />
        <div className="social-profile-actions">
          <button type="button" className="ig-btn-secondary" onClick={() => setComposerOpen((open) => !open)}>
            <Plus size={15} aria-hidden="true" />
            New post
          </button>
          <a className="ig-btn-secondary" href="/studio/create">Create room</a>
        </div>
      </div>

      {composerOpen && (
        <div className="social-card" ref={composerRef}>
          <input
            type="text"
            value={trackTitle}
            maxLength={80}
            placeholder="Song title or artist (optional)"
            onChange={(event) => setTrackTitle(event.target.value)}
          />
          <textarea
            ref={noteRef}
            rows={2}
            value={noteText}
            maxLength={240}
            placeholder="Share a note about what you’re playing…"
            onChange={(event) => setNoteText(event.target.value)}
          />
          <div className="ig-composer-actions">
            <button type="button" className="ig-btn-secondary" onClick={() => addEntry('drafts')} disabled={!noteText.trim() && !trackTitle.trim()}>
              Save draft
            </button>
            <button type="button" className="ig-btn-primary" onClick={() => addEntry('posts')} disabled={!noteText.trim() && !trackTitle.trim()}>
              Share post
            </button>
          </div>
        </div>
      )}
    </section>

    <nav className="social-tabs" aria-label="Profile content">
      {[['posts', 'Posts', Disc3], ['saved', 'Saved', Bookmark], ['drafts', 'Drafts', Clock]]
        .map(([value, label, Icon]) => <button type="button" key={value} aria-pressed={activeTab === value}
          onClick={() => setActiveTab(value)}>
          <Icon size={16} strokeWidth={1.8} aria-hidden="true" />
          <span>{label}</span>
        </button>)}
    </nav>

    <section className="guest-profile-section" aria-label={activeTab}>
      {currentItems.length > 0 ? (
        <div className="social-feed">
          {currentItems.map((item) => {
            const isSaved = saved.some((s) => s.id === item.id);
            return (
              <article key={item.id} className="social-card">
                <div>
                  <Disc3 size={18} aria-hidden="true" />
                  <time dateTime={item.createdAt}>{when.format(new Date(item.createdAt))}</time>
                </div>
                {item.track && <strong className="ig-content-track">{item.track}</strong>}
                {item.text && <p className="ig-content-text">{item.text}</p>}
                <div className="social-post-actions">
                  {activeTab === 'posts' && (
                    <button type="button" onClick={() => toggleSavePost(item)}>
                      <Bookmark size={13} aria-hidden="true" />
                      {isSaved ? 'Saved' : 'Save'}
                    </button>
                  )}
                  {activeTab === 'drafts' && (
                    <button type="button" className="ig-mini-primary" onClick={() => publishDraft(item)}>
                      Publish
                    </button>
                  )}
                  {activeTab !== 'saved' && confirmDeleteId === item.id ? <>
                    <span>Delete this {activeTab === 'drafts' ? 'draft' : 'post'}?</span>
                    <button type="button" onClick={() => setConfirmDeleteId(null)}>Cancel</button>
                    <button type="button" data-tone="danger" onClick={() => { removeItem(activeTab, item.id); setConfirmDeleteId(null); }}>
                      Confirm delete
                    </button>
                  </> : (
                    <button type="button" aria-label="Delete item" onClick={() => {
                      if (activeTab === 'saved') removeItem(activeTab, item.id);
                      else setConfirmDeleteId(item.id);
                    }}>
                      <Trash2 size={13} aria-hidden="true" />
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="social-empty">
          <span aria-hidden="true">
            {activeTab === 'posts' ? <Disc3 size={30} strokeWidth={1.6} /> : activeTab === 'saved' ? <Bookmark size={30} strokeWidth={1.6} /> : <Clock size={30} strokeWidth={1.6} />}
          </span>
          <h2>
            {activeTab === 'posts' ? 'No posts yet' : activeTab === 'saved' ? 'No saved posts' : 'No drafts yet'}
          </h2>
          <p>
            {activeTab === 'posts'
              ? 'Share your first listening moment with your followers.'
              : activeTab === 'saved'
                ? 'Bookmark your favourite tracks and posts to keep them handy.'
                : 'Start writing a post and save it as a draft to finish later.'}
          </p>
          {activeTab !== 'saved' && (
            <button type="button" className="ig-btn-primary" onClick={() => setComposerOpen(true)}>
              {activeTab === 'drafts' ? 'Write a draft' : 'Create your first post'}
            </button>
          )}
        </div>
      )}
    </section>

    <section className="social-empty social-profile-account">
        <h2>{guest ? 'Keep this profile everywhere' : unavailable ? 'Create your Duet account' : 'Make a Community profile'}</h2>
        <p>{guest
          ? 'You are using a guest profile on this device. Sign in or create an account to keep your name, username, and photo across devices, rooms, Karaoke, and chat.'
          : 'Keep your name, username, and uploaded photo across rooms, Karaoke, and chat.'}</p>
        <div className="social-profile-actions">
          <a className="studio-app-button" data-variant="primary" href="/sign-up">Create account</a>
          <a className="studio-app-button" href="/sign-in">Log in</a>
        </div>
    </section>
  </main>;
}

export default function CommunityProfile({ handle, edit, onListen }) {
  const session = useCommunitySession();
  const sessionLoad = useCommunitySessionLoad();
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

  if (!handle && session === null && sessionLoad.error) {
    return <main className="social-page"><h1>Profile</h1><div className="social-empty" role="alert">
      <p>{sessionLoad.error}</p>
      <button type="button" onClick={() => sessionLoad.retry?.()}>Retry loading account</button>
    </div></main>;
  }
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
          initial={editable.profile || { name: session.user.user_metadata?.display_name || session.user.user_metadata?.full_name || '', color: 'purple' }}
          onCancel={() => window.location.assign('/profile')}
          onSave={async (next, picture) => {
            const result = await saveAccountProfile(token, next, picture);
            window.location.assign('/profile');
            return result.profile;
          }} />
      </section> : editError ? <p role="alert">{editError} <button type="button" onClick={() => setAttempt((value) => value + 1)}>Retry</button></p>
        : <p role="status">Loading profile settings…</p>}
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
