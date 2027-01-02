// Start the page chunk and the public features request while React downloads.
const route = location.pathname.replace(/\/+$/, '') || '/';
const page = route === '/community' ? 'CommunityPage'
  : ['/messages', '/notifications'].includes(route) ? 'CommunityInbox'
  : /^\/profile(?:\/|$)/.test(route) ? 'CommunityProfile'
  : /^\/room\//.test(route) || route === '/demo' ? 'RoomView'
  : ['/', '/studio', '/studio/create', '/studio/join', '/tracks', '/live'].includes(route) ? 'LandingPage' : null;
const chunk = page && document.querySelector('meta[name="duet-page-' + page + '"]')?.content;
if (chunk && !navigator.connection?.saveData) {
  const link = document.createElement('link');
  link.rel = 'modulepreload';
  link.crossOrigin = 'anonymous';
  link.href = chunk;
  document.head.append(link);
}
const api = document.querySelector('meta[name="duet-api"]')?.content;
if (api && !window.duetFeaturesStarted) {
  const url = api + '/api/features';
  window.duetFeatureLoad = { url, response: fetch(url, { cache: 'no-store', signal: AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined }).catch(() => null) };
}

if (location.pathname === '/') {
  const portrait = document.createElement('link');
  portrait.rel = 'preload';
  portrait.as = 'image';
  portrait.href = '/home/twilight/hero-listener.webp';
  portrait.fetchPriority = 'high';
  document.head.append(portrait);
}
