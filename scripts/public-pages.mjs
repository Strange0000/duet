import { readFile, writeFile } from 'node:fs/promises';

const origin = 'https://duet-music-app.pages.dev';
const pages = [
  ['/', 'Duet — Share music and listen together in real time', 'One song. Same second.', 'Start a listening room, invite a friend, or join with a code. Build a shared queue and listen in sync.'],
  ['/features', 'Duet features — Shared queues, chat and synced playback', 'Make the room yours', 'Explore shared playback, queue voting, chat, lyrics and listening history. Share a song in Community and start a room with the people who discover it.'],
  ['/how-it-works', 'How Duet works — Start or join a shared listening room', 'From invite to play.', 'Choose a room name and access setting, send an invite, then play a track together. Guests can join a listening room without creating an account.'],
  ['/install', 'Install Duet — Windows and Android app', 'Take Duet everywhere.', 'Download Duet for Windows or Android. One song, same second, with notifications, a floating mini-player and automatic updates.'],
  ['/sync-demo', 'Duet sync demo — Try a two-listener playback session', 'Try the sync', 'Play the host and guest previews, move the playhead, and watch both timelines follow the same song before you open your own listening room.'],
];
const escape = value => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;').replaceAll('<', '&lt;');
const template = await readFile('dist/index.html', 'utf8');
for (const [path, title, heading, description] of pages) {
  const url = origin + path;
  const metadata = [
    ['name', 'description', description], ['property', 'og:title', title],
    ['property', 'og:description', description], ['property', 'og:url', url],
    ['property', 'og:type', 'website'], ['property', 'og:image', origin + '/social-preview.jpg'],
    ['name', 'twitter:card', 'summary_large_image'], ['name', 'twitter:image', origin + '/social-preview.jpg'],
  ].map(([attr, name, value]) => `<meta ${attr}="${name}" content="${escape(value)}">`).join('\n');
  const schema = { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Duet', url: origin };
  const html = template.replace(/<title>.*?<\/title>/, `<title>${escape(title)}</title>\n${metadata}\n<link rel="canonical" href="${url}">\n<script type="application/ld+json">${JSON.stringify(schema)}</script>`)
    .replace('<div id="root"></div>', `<div id="root"><main class="duet-entry"><h1>${heading}</h1><p>${description}</p><a href="/sign-in">Sign in</a> · <a href="/sign-up">Sign up</a> · <a href="/studio">Listening lobby</a></main></div>`);
  await writeFile(path === '/' ? 'dist/index.html' : 'dist' + path + '.html', html);
}
const paths = [...pages.map(([path]) => path), '/privacy', '/refund-policy'];
await writeFile('dist/sitemap.xml', '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">' + paths.map(path => '<url><loc>' + origin + path + '</loc></url>').join('') + '</urlset>\n');
