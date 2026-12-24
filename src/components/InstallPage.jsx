import React, { useEffect, useRef } from 'react';
import { ArrowRight, Bell, Download, Grab, LogIn, Monitor, PictureInPicture2, ShieldCheck, Smartphone, AppWindow, Zap } from 'lucide-react';
import './InstallPage.css';
import { install_room, install_studio } from '../assets-install-a.js';
import { install_landing, install_quick_wins } from '../assets-install-b.js';

const WINDOWS_URL = 'https://github.com/Strange0000/duet/releases/latest/download/Duet_0.3.0_x64-setup.exe';
const RELEASES_URL = 'https://github.com/Strange0000/duet/releases/latest';
const isAndroid = /Android/i.test(navigator.userAgent || '');

const pins = [
  { img: install_room, title: 'The room, full screen', text: 'Queue, lyrics and your people — one calm three-column stage.', tall: true },
  { img: '/home/twilight/hero-listener.webp', title: 'Same song. Same second.', text: 'You on Windows, them on Android. Still together.' },
  { img: install_studio, title: 'Your lobby', text: 'Live rooms, friends and trending tracks the moment you open.' },
  { img: '/home/twilight/feature-karaoke.webp', title: 'Karaoke nights', text: 'Synced lyrics with a stage that fills the screen.', tall: true },
  { img: install_landing, title: 'A front door worth opening', text: 'Sign in once. Duet remembers you, your window and your last room.' },
  { img: install_quick_wins, title: 'Fast, even when the server naps', text: 'Cached profile, friends and lyrics show instantly.' },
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
  ['Android asks about “unknown apps”. What do I tap?', 'The APK comes directly from Duet’s GitHub releases, not the Play Store. Allow install from your browser once, install Duet, then you can turn the permission back off.'],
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

function DownloadCard({ kind }) {
  const windows = kind === 'windows';
  return (
    <article className="install-download" data-kind={kind}>
      <img src={windows ? install_room : '/home/twilight/hero-listener.webp'} alt={windows ? 'Duet room on Windows' : 'Listening with Duet on Android'} />
      <div className="install-download-body">
        <p className="install-platform">{windows ? <Monitor size={18} /> : <Smartphone size={18} />} {windows ? 'Windows' : 'Android'}</p>
        <h3>{windows ? 'Duet for Windows' : 'Duet for Android'}</h3>
        <p>{windows
          ? 'Tray, notifications, PiP mini-player and automatic updates. The full desktop stage.'
          : 'Rooms in your pocket, background playback and Google sign-in deep links.'}</p>
        <ol>
          <li>Download the {windows ? 'installer (.exe)' : 'APK'}</li>
          <li>{windows ? 'Run it — install over any older Duet, no uninstall needed' : 'Allow install from browser once, then open the APK'}</li>
          <li>Sign in or continue as guest, start a room</li>
        </ol>
        <a className="install-cta" href={windows ? WINDOWS_URL : RELEASES_URL}>
          <Download size={19} /> {windows ? 'Download for Windows' : 'Get the Android APK'}
        </a>
        <small>{windows
          ? <>v0.3.0 · Windows 10/11 · <a href={RELEASES_URL}>all releases</a></>
          : <>Latest APK on the <a href={RELEASES_URL}>releases page</a> — a direct APK link lands here once Android releases are published there.</>}</small>
      </div>
    </article>
  );
}

export default function InstallPage() {
  const order = isAndroid ? ['android', 'windows'] : ['windows', 'android'];
  return (
    <main className="install-page">
      <header className="install-header">
        <a href="/" className="install-brand"><img src="/duet-icon.svg" alt="" width="32" height="32" />Duet</a>
        <nav><a href="/how-it-works">How it works</a><a href="/features">Room features</a><a href="/studio">Studio</a></nav>
        <a className="install-pill" href="#download">Install</a>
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
          {pins.map((pin, i) => (
            <figure key={pin.title} className={`install-pin ${pin.tall ? 'is-tall' : ''}`} style={{ '--d': `${i * 0.7}s` }}>
              <img src={pin.img} alt="" loading={i > 2 ? 'lazy' : undefined} />
              <figcaption><strong>{pin.title}</strong><span>{pin.text}</span></figcaption>
            </figure>
          ))}
        </div>
      </section>

      <section id="download" className="install-section">
        <Reveal><h2>Pick your stage</h2><p>Both apps join the same rooms. Start on one, continue on the other.</p></Reveal>
        <div className="install-downloads">
          {order.map((kind) => <Reveal key={kind}><DownloadCard kind={kind} /></Reveal>)}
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
          {['Download Duet for Windows or Android', 'Install and sign in with Google, email, or as a guest', 'Create a room and share the code', 'Press play — everyone hears the same second'].map((step, i) => (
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
          <a className="install-cta" href={isAndroid ? RELEASES_URL : WINDOWS_URL}><Download size={19} /> {isAndroid ? 'Get the Android APK' : 'Download for Windows'}</a>
          <a className="install-ghost" href="/studio">Continue on web <ArrowRight size={17} /></a>
        </div>
      </section>

      <div className="install-sticky-bar">
        <span><strong>Duet</strong> free for {isAndroid ? 'Android' : 'Windows'}</span>
        <a href={isAndroid ? RELEASES_URL : WINDOWS_URL}>Install</a>
      </div>
    </main>
  );
}
