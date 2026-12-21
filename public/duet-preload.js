if (location.pathname === '/') {
  const portrait = document.createElement('link');
  portrait.rel = 'preload';
  portrait.as = 'image';
  portrait.href = '/home/twilight/hero-listener.webp';
  portrait.fetchPriority = 'high';
  document.head.append(portrait);
}
