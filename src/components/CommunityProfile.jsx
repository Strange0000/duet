import { useFeature } from '../services/features';
import React, { useEffect, useRef, useState } from 'react';
import { Bell, Bookmark, CalendarDays, Camera, ChevronDown, Clock, Disc3, FileEdit, Grid3X3, History, Menu, MessageCircle, MoreHorizontal, Plus, Radio, Settings, Share2, Sparkles, SquarePlus, Trash2, UserRound, UserRoundPlus, UsersRound, X } from 'lucide-react';
import { isAndroidApp } from '../utils/androidApp';
import { accountClient, accountsAvailable, requestAccount, saveAccountProfile } from '../services/accountClient';
import { communityPhoto, communityRequest, shareCommunityPath, useCommunityData, useCommunitySession, useCommunitySessionLoad } from '../services/communityClient';
import { LoadMore, mergePage } from './LoadMore';
import { CommunityAvatar, FollowControl, MorePosts, Posts, postLink, profilePath, ShareControl } from './CommunityPage';
import ListenerProfile, { ListenerAvatar } from './ListenerProfile';
import { loadLocalCollection, loadListenerProfile, saveLocalCollection, saveListenerProfile } from '../utils/listenerProfile';
import { displayHandle } from './CommunityIdentity';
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

// --- Android Instagram profile chrome (approved design 2026-12-30) ---
// Flat white/black, no app logo/bell/gear bar on the profile: the top
// bar is handle + create + menu (own/guest) or handle + more (other).
// Menu/create/more open flat bottom sheets wired to real destinations.
function IgSheet({ label, close, children }) {
  useEffect(() => {
    const escape = (event) => { if (event.key === 'Escape') close(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [close]);
  return <div className="ig-sheet-backdrop" onClick={close}>
    <section className="ig-sheet" role="dialog" aria-modal="true" aria-label={label}
      onClick={(event) => event.stopPropagation()}>
      <span className="ig-sheet-grab" aria-hidden="true" />
      {children}
    </section>
  </div>;
}

function IgSheetLink({ href, icon: Icon, children }) {
  return <a className="ig-sheet-row" href={href}><Icon size={22} aria-hidden="true" />{children}</a>;
}

function IgMenuSheet({ close, guest }) {
  return <IgSheet label="Profile menu" close={close}>
    <IgSheetLink href="/settings" icon={Settings}>Settings</IgSheetLink>
    <IgSheetLink href="/notifications" icon={Bell}>Notifications</IgSheetLink>
    <IgSheetLink href="/settings/notifications" icon={Bell}>Notification settings</IgSheetLink>
    <IgSheetLink href="/history" icon={History}>Listening history</IgSheetLink>
    <IgSheetLink href="/recap" icon={Sparkles}>Monthly recap</IgSheetLink>
    <IgSheetLink href="/scheduled" icon={CalendarDays}>Scheduled rooms</IgSheetLink>
    <IgSheetLink href="/friends" icon={UsersRound}>Friends</IgSheetLink>
    {guest && <IgSheetLink href="/sign-in" icon={UserRound}>Log in</IgSheetLink>}
  </IgSheet>;
}

function IgCreateSheet({ close, onNewPost }) {
  return <IgSheet label="Create" close={close}>
    {onNewPost
      ? <button type="button" className="ig-sheet-row" onClick={() => { close(); onNewPost(); }}>
          <SquarePlus size={22} aria-hidden="true" />New post</button>
      : <IgSheetLink href="/community" icon={SquarePlus}>New post</IgSheetLink>}
    <IgSheetLink href="/studio/create" icon={Radio}>Create a room</IgSheetLink>
    <IgSheetLink href="/scheduled" icon={CalendarDays}>Schedule a room</IgSheetLink>
  </IgSheet>;
}

// Own/guest top bar: handle⌄ (account menu) + create + ☰ (menu).
function IgTopBar({ label, sheet, setSheet, guest, onNewPost }) {
  return <>
    <div className="ig-profile-topbar">
      <button type="button" className="ig-profile-handle-btn" aria-label="Account options"
        aria-expanded={sheet === 'menu'} onClick={() => setSheet('menu')}>
        <strong>{label}</strong><ChevronDown size={16} aria-hidden="true" />
      </button>
      <span className="ig-profile-topbar-actions">
        <button type="button" aria-label="Create" aria-expanded={sheet === 'create'}
          onClick={() => setSheet('create')}><SquarePlus size={26} strokeWidth={1.8} aria-hidden="true" /></button>
        <button type="button" aria-label="Menu" aria-expanded={sheet === 'menu'}
          onClick={() => setSheet('menu')}><Menu size={27} strokeWidth={1.9} aria-hidden="true" /></button>
      </span>
    </div>
    {sheet === 'menu' && <IgMenuSheet guest={guest} close={() => setSheet(null)} />}
    {sheet === 'create' && <IgCreateSheet onNewPost={onNewPost} close={() => setSheet(null)} />}
  </>;
}

function IgAvatar({ own, children }) {
  return <div className="ig-profile-avatar">
    <div className="ig-avatar-ring"><div className="ig-avatar-gap">{children}</div></div>
    {own && <a className="ig-avatar-plus" href="/settings/profile" aria-label="Add profile photo">
      <Plus size={14} strokeWidth={2.6} aria-hidden="true" /></a>}
  </div>;
}

function IgHighlights({ onNew }) {
  return <nav className="ig-profile-highlights" aria-label="Shortcuts">
    <a href="/history"><span aria-hidden="true"><Clock size={26} strokeWidth={1.7} /></span>History</a>
    <a href="/recap"><span aria-hidden="true"><Sparkles size={26} strokeWidth={1.7} /></span>Recap</a>
    <a href="/scheduled"><span aria-hidden="true"><CalendarDays size={26} strokeWidth={1.7} /></span>Scheduled</a>
    <button type="button" onClick={onNew}><span aria-hidden="true"><Plus size={24} strokeWidth={1.7} /></span>New</button>
  </nav>;
}

function IgEmptyPosts({ own, name }) {
  return <div className="ig-empty-state">
    <span className="ig-empty-icon" aria-hidden="true"><Camera size={34} strokeWidth={1.6} /></span>
    <h2>No posts yet</h2>
    <p>{own ? 'Share your first listening moment with your followers.'
      : `When ${name} shares a listening moment, it will appear here.`}</p>
    {own && <a className="ig-empty-cta" href="/community">Create your first post</a>}
  </div>;
}

function ProfileContent({ handle, viewer, token, onListen }) {
  const feed = useFeature('community');
  const friends = useFeature('friends');
  const messages = useFeature('messages');
  const memories = useFeature('dedications');
  const [selected, setTab] = useState(() => {
    const param = typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('tab');
    return ['posts', 'rooms', 'about', 'saved'].includes(param) ? param : 'posts';
  });
  const [layout, setLayout] = useState('grid');
  const [showPeople, setShowPeople] = useState(null);
  const [sheet, setSheet] = useState(null);
  const [shareFeedback, setShareFeedback] = useState(null);
  const path = '/profiles/' + encodeURIComponent(handle);
  const own = viewer?.handle === handle;
  const tab = selected === 'saved' && !own ? 'posts'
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

  const androidProfile = isAndroidApp();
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
  // Android actions exactly as designed: own = flat grey Edit/Share +
  // person-add square (find people); other = plum Follow + grey
  // Message + person-add. Compare/Share for other move to the ⋯ sheet.
  const followControl = <FollowControl subject={profile} viewer={viewer} token={token} onChange={(state) => resource.update(({ profile: current }) => ({
    profile: { ...current, ...state, counts: { ...current.counts,
      followers: current.counts.followers + Number(state.following) - Number(current.following) } },
  }))} />;
  const personAdd = <a className="ig-person-add" href="/friends" aria-label="Find people">
    <UserRoundPlus size={19} strokeWidth={1.9} aria-hidden="true" /></a>;
  const androidActions = own ? <>
      <a className="ig-btn-grey" href="/settings/profile">Edit profile</a>
      <ShareControl path={profilePath(handle)} label="Share profile" />
      {personAdd}
    </> : <>
      {followControl}
      {messages && (profile.following
        ? <a className="ig-btn-grey" href={'/messages?to=' + encodeURIComponent(handle)}>Message</a>
        : <button type="button" className="ig-btn-grey" disabled aria-describedby="message-reason">Message</button>)}
      {personAdd}
    </>;
  const handleLabel = (displayHandle(profile) || profile.name).replace(/^@/, '');
  const profileStats = <>
    {feed && <button type="button" onClick={() => setTab('posts')}><strong>{profile.counts.posts}</strong><span>{androidProfile ? 'posts' : 'Posts'}</span></button>}
    <button type="button" onClick={() => setShowPeople('followers')}><strong>{profile.counts.followers}</strong><span>{androidProfile ? 'followers' : 'Followers'}</span></button>
    <button type="button" onClick={() => setShowPeople('following')}><strong>{profile.counts.following}</strong><span>{androidProfile ? 'following' : 'Following'}</span></button>
  </>;
  // Android header carries no social-card class: glass card rules
  // outranked the transparent header, so the old card still painted.
  return <main className={androidProfile ? 'social-page ig-profile-page duet-android-profile' : 'social-page'} data-profile-kind={own ? 'own' : 'other'}>
    {androidProfile ? (
    <section className="ig-profile-header" aria-labelledby="listener-profile-title">
      {own
        ? <IgTopBar label={handleLabel} sheet={sheet} setSheet={setSheet} />
        : <>
          <div className="ig-profile-topbar">
            <strong className="ig-profile-handle-label">{handleLabel}</strong>
            <span className="ig-profile-topbar-actions">
              <button type="button" aria-label="More options" aria-expanded={sheet === 'more'}
                onClick={() => setSheet('more')}><MoreHorizontal size={27} strokeWidth={1.9} aria-hidden="true" /></button>
            </span>
          </div>
          {sheet === 'more' && <IgSheet label="Profile options" close={() => setSheet(null)}>
            <button type="button" className="ig-sheet-row" onClick={async () => {
              setShareFeedback(await shareCommunityPath(profilePath(handle)));
            }}><Share2 size={22} aria-hidden="true" />Share profile</button>
            {shareFeedback === '' && <p className="ig-sheet-note" role="status">Link copied.</p>}
            {shareFeedback && <input className="ig-sheet-input" aria-label="Copy this link" readOnly
              value={shareFeedback} onFocus={(event) => event.target.select()} />}
            {friends && viewer && <IgSheetLink href={'/friends?with=' + encodeURIComponent(handle)} icon={UsersRound}>Compare music</IgSheetLink>}
          </IgSheet>}
        </>}
      <div className="ig-profile-top">
        <IgAvatar own={own}><CommunityAvatar profile={profile} /></IgAvatar>
        <div className="ig-profile-stats" aria-label="Profile statistics">{profileStats}</div>
      </div>
      <div className="ig-profile-bio-block">
        <h1 id="listener-profile-title" className="ig-profile-name">{profile.name}</h1>
        {profile.genres.length > 0 && <p className="ig-profile-genres">{profile.genres.join(' · ')}</p>}
        {profile.bio && <p className="ig-profile-bio">{profile.bio}</p>}
      </div>
      <div className="ig-profile-actions">{androidActions}</div>
      {messages && !own && !profile.following && <p className="ig-message-reason" id="message-reason">Follow this listener to start a conversation.</p>}
      {own && <IgHighlights onNew={() => setSheet('create')} />}
    </section>
    ) : (
    <section className="social-card social-profile" aria-labelledby="listener-profile-title">
      <div className="social-profile-info">
        <CommunityAvatar profile={profile} />
        <div><h1 id="listener-profile-title">{profile.name}</h1>{displayHandle(profile) && <p className="social-muted">{displayHandle(profile)}</p>}</div>
        {own && <a href="/settings" className="studio-app-button social-settings-gear" aria-label="Settings" title="Settings"><Settings size={18} aria-hidden="true" /></a>}
      </div>
      {profile.bio && <p className="social-bio">{profile.bio}</p>}
      {profile.genres.length > 0 && <ul className="social-genres" aria-label="Favourite genres">{profile.genres.map((genre) => <li key={genre}>{genre}</li>)}</ul>}
      <div className="social-profile-actions">{profileActions}</div>
      {messages && !own && !profile.following && <p className="social-muted" id="message-reason">Follow this listener to start a conversation.</p>}
      <div className="social-stats" aria-label="Profile statistics">{profileStats}</div>
    </section>
    )}
    <nav className={androidProfile ? 'ig-profile-tabs' : 'social-tabs'} aria-label="Profile sections">
      {(androidProfile
        ? (own ? [['posts', 'Posts', Grid3X3], ['rooms', 'Rooms', Radio], ['saved', 'Saved', Bookmark], ['about', 'About', UserRound]]
          : [['posts', 'Posts', Grid3X3], ['rooms', 'Rooms', Radio], ['about', 'About', UserRound]])
        : (own ? [...tabs, ['saved', 'Saved']] : tabs).map(([value, label]) => [value, label, null]))
        .filter(([key]) => feed || !['posts', 'saved'].includes(key))
        .map(([value, label, Icon]) => <button type="button" key={value} aria-pressed={tab === value}
          aria-label={androidProfile ? label : undefined} title={androidProfile ? label : undefined}
          onClick={() => setTab(value)}>{Icon ? <Icon size={25} strokeWidth={1.8} aria-hidden="true" /> : label}</button>)}
    </nav>
    {own && tab === 'saved' && <section className={androidProfile ? 'ig-tab-section' : undefined} aria-label="Saved posts">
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
        showFollow={false} empty={androidProfile ? <IgEmptyPosts own={own} name={profile.name} />
          : <div className="social-empty"><p>No posts yet.</p>
          {own && <a className="studio-app-button" href="/community">Create a post</a>}</div>} />}
      {posts.data?.hasMore && <MorePosts key={handle} resource={posts}
        path={'/posts?author=' + encodeURIComponent(handle)} token={token} />}
    </>}
    {tab === 'rooms' && <section className={androidProfile ? 'ig-tab-section' : 'social-empty'} aria-label="Rooms hosted">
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
    {tab === 'about' && <section className={androidProfile ? 'ig-tab-section' : 'social-empty'} aria-label="About">
      <h2>About {profile.name}</h2>
      <p>{profile.bio || 'No bio yet.'}</p>
      {profile.genres.length > 0 && <p>Favourite genres: {profile.genres.join(', ')}</p>}
    </section>}
    {showPeople && <PeopleDialog handle={handle} kind={showPeople} token={token} close={() => setShowPeople(null)} />}
  </main>;
}

function GuestProfile({ unavailable }) {
  const [guest, setGuest] = useState(() => loadListenerProfile());
  const [activeTab, setActiveTab] = useState(() => {
    if (typeof window === 'undefined') return 'posts';
    const param = new URLSearchParams(window.location.search).get('tab');
    return ['posts', 'saved', 'drafts'].includes(param) ? param : 'posts';
  });
  const [posts, setPosts] = useState(() => loadLocalCollection('posts'));
  const [saved, setSaved] = useState(() => loadLocalCollection('saved'));
  const [drafts, setDrafts] = useState(() => loadLocalCollection('drafts'));
  const [composerOpen, setComposerOpen] = useState(false);
  const [noteText, setNoteText] = useState('');
  const [trackTitle, setTrackTitle] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState(null);
  const [sheet, setSheet] = useState(null);
  const composerRef = useRef(null);
  const noteRef = useRef(null);
  // Instagram-style guest profile is Android-only; website/Windows keep
  // the plain Duet profile layout.
  const android = isAndroidApp();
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

  return <main className={android ? 'social-page ig-profile-page duet-android-profile guest-profile-page' : 'social-page guest-profile-page'} data-profile-kind="guest">
    <section className={android ? 'ig-profile-header' : 'social-card social-profile'} aria-labelledby="guest-profile-name">
      {android && <IgTopBar label={guest?.username || guest?.name || 'Duet listener'} guest
        sheet={sheet} setSheet={setSheet} onNewPost={() => setComposerOpen(true)} />}
      <div className={android ? 'ig-profile-top' : 'social-profile-info'}>
        {android
          ? <IgAvatar own>{guest?.avatar ? <ListenerAvatar avatar={guest.avatar} />
              : <span className="ig-avatar-letter">{(guest?.name || 'D')[0].toUpperCase()}</span>}</IgAvatar>
          : <div className="guest-profile-avatar">
              {guest?.avatar ? <ListenerAvatar avatar={guest.avatar} /> : <span>{(guest?.name || 'D')[0].toUpperCase()}</span>}
            </div>}
        <div className={android ? 'ig-profile-stats' : 'social-stats'} aria-label="Profile counts">
          <button type="button" onClick={() => setActiveTab('posts')}><strong>{posts.length}</strong><span>{posts.length === 1 ? 'post' : 'posts'}</span></button>
          <button type="button" onClick={() => setActiveTab('saved')}><strong>{saved.length}</strong><span>saved</span></button>
          <button type="button" onClick={() => setActiveTab('drafts')}><strong>{drafts.length}</strong><span>{drafts.length === 1 ? 'draft' : 'drafts'}</span></button>
        </div>
      </div>
      <div className={android ? 'ig-profile-bio-block' : undefined}>
        <h1 id="guest-profile-name" className={android ? 'ig-profile-name' : undefined}>{guest?.name || 'Duet listener'}</h1>
        {!guest?.username && <p className={android ? 'ig-profile-genres' : 'social-muted'}>Add a @username in Edit profile</p>}
        {guest?.bio && <p className={android ? 'ig-profile-bio' : 'social-bio'}>{guest.bio}</p>}
      </div>

      <div className={android ? 'ig-profile-actions' : 'social-profile-actions'}>
        <a className={android ? 'ig-btn-grey' : 'ig-btn-primary ig-profile-edit-btn'} href="/settings/profile">Edit profile</a>
        <ShareControl path="/" label={android ? 'Share profile' : 'Share Duet'} />
        {android && <a className="ig-person-add" href="/friends" aria-label="Find people">
          <UserRoundPlus size={19} strokeWidth={1.9} aria-hidden="true" /></a>}
        {!android && <div className="social-profile-actions">
          <button type="button" className="ig-btn-secondary" onClick={() => setComposerOpen((open) => !open)}>
            <Plus size={15} aria-hidden="true" />
            New post
          </button>
          <a className="ig-btn-secondary" href="/studio/create">Create room</a>
        </div>}
      </div>
      {android && <IgHighlights onNew={() => setSheet('create')} />}

      {composerOpen && (
        <div className={android ? 'ig-composer-card' : 'social-card'} ref={composerRef}>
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

    <nav className={android ? 'ig-profile-tabs' : 'social-tabs'} aria-label="Profile content">
      {[['posts', 'Posts', Grid3X3], ['saved', 'Saved', Bookmark], ['drafts', 'Drafts', FileEdit]]
        .map(([value, label, Icon]) => <button type="button" key={value} aria-pressed={activeTab === value}
          aria-label={android ? label : undefined} title={android ? label : undefined}
          onClick={() => setActiveTab(value)}>
          <Icon size={android ? 25 : 16} strokeWidth={1.8} aria-hidden="true" />
          {!android && <span>{label}</span>}
        </button>)}
    </nav>

    <section className={android ? 'ig-profile-grid-section' : 'guest-profile-section'} aria-label={activeTab}>
      {currentItems.length > 0 ? (
        <div className={android ? 'ig-content-grid' : 'social-feed'}>
          {currentItems.map((item) => {
            const isSaved = saved.some((s) => s.id === item.id);
            return (
              <article key={item.id} className={android ? 'ig-content-card' : 'social-card'}>
                <div className={android ? 'ig-content-card-head' : undefined}>
                  <Disc3 size={18} aria-hidden="true" />
                  <time dateTime={item.createdAt}>{when.format(new Date(item.createdAt))}</time>
                </div>
                {item.track && <strong className="ig-content-track">{item.track}</strong>}
                {item.text && <p className="ig-content-text">{item.text}</p>}
                <div className={android ? 'ig-content-actions' : 'social-post-actions'}>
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
        <div className={android ? 'ig-empty-state' : 'social-empty'}>
          <span className={android ? 'ig-empty-icon' : undefined} aria-hidden="true">
            {activeTab === 'posts' ? <Camera size={34} strokeWidth={1.6} /> : activeTab === 'saved' ? <Bookmark size={30} strokeWidth={1.6} /> : <FileEdit size={30} strokeWidth={1.6} />}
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
            <button type="button" className={android ? 'ig-empty-cta' : 'ig-btn-primary'} onClick={() => setComposerOpen(true)}>
              {activeTab === 'drafts' ? 'Write a draft' : 'Create your first post'}
            </button>
          )}
        </div>
      )}
    </section>

    <section className={android ? 'ig-guest-signin' : 'social-empty social-profile-account'}>
        <h2>{guest ? 'Keep this profile everywhere' : unavailable ? 'Create your Duet account' : 'Make a Community profile'}</h2>
        <p>{guest
          ? 'You are using a guest profile on this device. Sign in or create an account to keep your name, username, and photo across devices, rooms, Karaoke, and chat.'
          : 'Keep your name, username, and uploaded photo across rooms, Karaoke, and chat.'}</p>
        <div className={android ? 'ig-guest-signin-actions' : 'social-profile-actions'}>
          <a className={android ? 'ig-btn-plum' : 'studio-app-button'} data-variant={android ? undefined : 'primary'} href="/sign-up">Create account</a>
          <a className={android ? 'ig-btn-grey' : 'studio-app-button'} href="/sign-in">Log in</a>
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
