import React, { useEffect, useRef } from 'react';
import { ArrowLeft, ArrowRight, Bell, Download, Grab, LogIn, Monitor, PictureInPicture2, ShieldCheck, Smartphone, AppWindow, Zap } from 'lucide-react';
import './InstallPage.css';
import { install_room, install_studio } from '../assets-install-a.js';
import { install_landing, install_quick_wins } from '../assets-install-b.js';
// Real photography via Pexels (free license) — sources in assets-install-f/g.js
import { photo_friends, photo_karaoke, photo_commute } from '../assets-install-f.js';
import { photo_desktop, photo_friends2, photo_laptop } from '../assets-install-g.js';
import { card_windows, card_android } from '../assets-install-h.js';
import { getHomeTheme } from '../utils/appearance';

// Same-origin downloads: installers are fetched into public/downloads at
// website build time (scripts/fetch-downloads.mjs), so users never see GitHub.
const WINDOWS_URL = '/downloads/Duet-Setup.exe';
const ANDROID_URL = '/downloads/Duet.apk';
const RELEASES_URL = 'https://github.com/Strange0000/duet/releases/latest';
const isAndroid = /Android/i.test(navigator.userAgent || '');

const pins = [
  { img: photo_friends, title: 'Same song. Same second.', text: 'You on Windows, them on Android. Still together.' },
  { img: photo_karaoke, title: 'Karaoke nights', text: 'Synced lyrics with a stage that fills the screen.' },
  { img: photo_commute, title: 'In your pocket', text: 'Rooms, background playback and your people — anywhere.' },
  { img: install_room, title: 'The room, full screen', text: 'Queue, lyrics and your people — one calm three-column stage.' },
  { img: photo_friends2, title: 'Your people, live', text: 'Live rooms, friends and trending tracks the moment you open.' },
  { img: photo_desktop, title: 'On your desktop', text: 'Notifications, tray and a floating mini-player while you work.' },
];

const features = [
  [Bell, 'Windows notifications', 'Chat, invites and join requests pop up like Discord — click to jump straight in.'],
  [PictureInPicture2, 'Mini-player PiP', 'Minimize Duet and the song floats with you, always on top.'],
  [AppWindow, 'Tray controls', 'Open Duet, end the room, or quit — right from the system tray.'],
  [LogIn, 'Google sign-in', 'One tap in your browser, straight back into the app.'],
  [Grab, 'Draggable dock bar', 'Browse Duet while the room plays. Park the player anywhere.'],
  [Zap, 'Instant screens', 'Profile, friends and lyrics load from cache while fresh data arrives.'],
];

const faqs = [
  ['Windows says “unknown publisher”. Is Duet safe?', 'Yes. That SmartScreen note appears because the installer is not code-signed yet. Click “More info”, then “Run anyway”. Duet installs per-user and updates itself after that.'],
  ['Android asks about “unknown apps”. What do I tap?', 'The APK comes directly from this website, not the Play Store. Allow install from your browser once, install Duet, then you can turn the permission back off.'],
  ['How do updates work?', 'Windows: open Duet and the small splash checks, downloads and restarts into the new version automatically. Android: download the newer APK over the old one — your sign-in stays.'],
  ['What do I need to run it?', 'Windows 10/11 64-bit, or Android 8+. A free account or guest mode, and internet for rooms. YouTube playback is free; Spotify audio needs Premium.'],
];

function Reveal({ children, className = '' }) {
  const ref = useRef(null);
  useEffect(() => {
    const node = ref.current;
    if (!node) return undefined;
    const io = new IntersectionObserver(([e]) => {
      if (e.isIntersecting) { node.classList.add('is-in'); io.disconnect(); }
    }, { threshold: 0.12 });
    io.observe(node);
    return () => io.disconnect();
  }, []);
  return <div ref={ref} className={`install-reveal ${className}`}>{children}</div>;
}

function DownloadCard({ kind, available }) {
  const windows = kind === 'windows';
  return (
    <article className="install-download" data-kind={kind}>
      <img src={windows ? card_windows : card_android} alt={windows ? 'Duet on a Windows desktop' : 'Listening with Duet on Android'} />
      <div className="install-download-body">
        <p className="install-platform">{windows ? <Monitor size={18} /> : <Smartphone size={18} />} {windows ? 'Windows' : 'Android'}</p>
        <h3>{windows ? 'Duet for Windows' : 'Duet for Android'}</h3>
        <p>{windows
          ? 'Tray, notifications, PiP mini-player and automatic updates. The full desktop stage.'
          : 'Rooms in your pocket, background playback and Google sign-in deep links.'}</p>
        {available ? <><ol>
          <li>Download the {windows ? 'installer (.exe)' : 'APK'}</li>
          <li>{windows ? 'Run it — install over any older Duet, no uninstall needed' : 'Allow install from browser once, then open the APK'}</li>
          <li>Sign in or continue as guest, start a room</li>
        </ol>
        <a className="install-cta" href={windows ? WINDOWS_URL : ANDROID_URL}>
          <Download size={19} /> {windows ? 'Download for Windows' : 'Get the Android APK'}
        </a></> : <p role="status">{available == null ? 'Checking download…' : 'Download unavailable. '}
          {available === false && <a href="/studio">Open Duet on the web</a>}
        </p>}
        {available && <small>{windows
          ? <>Windows 10/11 · direct download from Duet · <a href={RELEASES_URL}>all releases</a></>
          : <>Android 8+ · direct APK download from Duet</>}</small>}
      </div>
    </article>
  );
}

export default function InstallPage({ appearance = getHomeTheme() }) {
  const [downloads, setDownloads] = React.useState(null);
  useEffect(() => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 8000);
    let active = true;
    fetch('/downloads/manifest.json', { signal: controller.signal, cache: 'no-store' })
      .then(response => response.ok ? response.json() : {})
      .then(data => { if (active) setDownloads(data || {}); })
      .catch(() => { if (active) setDownloads({}); })
      .finally(() => clearTimeout(timeout));
    return () => { active = false; clearTimeout(timeout); controller.abort(); };
  }, []);
  const order = isAndroid ? ['android', 'windows'] : ['windows', 'android'];
  return (
    <main className="install-page" data-theme={appearance}>
      <header className="install-header">
        <a href="/" className="install-back"><ArrowLeft size={18} /> Back</a>
        <a href="/" className="install-brand"><img src="/duet-icon.svg" alt="" width="32" height="32" />Duet</a>
      </header>

      <section className="install-hero">
        <div className="install-hero-copy">
          <span className="install-eq" aria-hidden="true"><i /><i /><i /><i /></span>
          <h1>Take Duet <em>everywhere.</em></h1>
          <p>One song. Same second. Now on your Windows desktop and in your pocket — with notifications, a floating mini-player, and updates that handle themselves.</p>
          <div className="install-hero-actions">
            <a className="install-cta" href="#download"><Download size={19} /> Get the app</a>
            <a className="install-ghost" href="/studio">Open web version <ArrowRight size={17} /></a>
          </div>
          <small><ShieldCheck size={15} /> Free · Guest mode · No card, ever</small>
        </div>
        <div className="install-masonry install-hero-pins" aria-label="Duet app previews">
          {pins.slice(0, 6).map((pin, i) => (
            <figure key={pin.title} className={`install-pin ${pin.tall ? 'is-tall' : ''}`} style={{ '--d': `${i * 0.7}s` }}>
              <img src={pin.img} alt="" loading={i > 2 ? 'lazy' : undefined} />
              <figcaption><strong>{pin.title}</strong><span>{pin.text}</span></figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section id="download" className="install-section">
        <Reveal><h2>Pick your stage</h2><p>Use the same room code on desktop and mobile.</p></Reveal>
        <div className="install-downloads">
          {order.map((kind) => <Reveal key={kind}><DownloadCard kind={kind} available={downloads && downloads[kind] === true} /></Reveal>)}
        </div>
      </section>

      <section className="install-section">
        <Reveal><h2>Why install?</h2><p>The web version sings. The app stays with you.</p></Reveal>
        <div className="install-masonry install-feature-pins">
          {features.map(([Icon, title, text], i) => (
            <Reveal key={title} className={i % 3 === 0 ? 'is-tall' : ''}>
              <article className="install-feature">
                <Icon size={26} aria-hidden="true" />
                <h3>{title}</h3><p>{text}</p>
              </article>
            </Reveal>
          ))}
        </div>
      </section>

      <section className="install-section install-how">
        <Reveal><h2>Listening together in a minute</h2></Reveal>
        <ol>
          {['Install Duet or open the web version', 'Install and sign in with Google, email, or as a guest', 'Create a room and share the code', 'Press play — everyone hears the same second'].map((step, i) => (
            <Reveal key={step}><li><span>{i + 1}</span>{step}</li></Reveal>
          ))}
        </ol>
      </section>

      <section className="install-section">
        <Reveal><h2>Questions, answered</h2></Reveal>
        <div className="install-faqs">
          {faqs.map(([q, a]) => (
            <Reveal key={q}><details><summary>{q}</summary><p>{a}</p></details></Reveal>
          ))}
        </div>
      </section>

      <section className="install-final">
        <h2>Your next song is already playing somewhere.</h2>
        <p>Install Duet and be there for the same second.</p>
        <div className="install-hero-actions">
          <a className="install-cta" href="#download"><Download size={19} /> See download options</a>
          <a className="install-ghost" href="/studio">Continue on web <ArrowRight size={17} /></a>
        </div>
      </section>

      {downloads?.[order[0]] === true && <div className="install-sticky-bar">
        <span><strong>Duet</strong> free for {isAndroid ? 'Android' : 'Windows'}</span>
        <a href={isAndroid ? ANDROID_URL : WINDOWS_URL}>Install</a>
      </div>}
    </main>
  );
}
