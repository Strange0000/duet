import React, { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  AlertTriangle,
  AlignCenter,
  ClipboardPaste,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  Flame,
  HelpCircle,
  ListMusic,
  Mic,
  MicOff,
  Maximize2,
  MicVocal,
  Minimize2,
  MoreHorizontal,
  Minus,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Share2,
  SkipForward,
  Sparkles,
  Square,
  Trophy,
  Users,
  Volume2,
  X,
  Youtube,
} from 'lucide-react';
import { formatTime } from '../data/mockTracks';
import { coverArt } from '../utils/coverArt';
import { renderLyricPoster } from '../utils/lyricPoster';
import { fetchInstrumentalVersions, INSTRUMENTAL_TYPES } from '../services/instrumentalApi';
import { getSyncedLyrics } from '../services/apiClient';
import {
  applySinkId,
  formatMicOptionLabel,
  formatOutputOptionLabel,
  isBluetoothHandsFreeLabel,
  pickPreferredStereoOutput,
  setPreferredMicId,
  setPreferredOutputId,
  useAudioDevices,
  useAudioPrefs,
} from '../utils/audioDevices';
import { StageLight, sharePoster } from '../karaoke/StageLight';
import { timedWords } from '../karaoke/pitch';
import { cachedLyrics, lyricsCacheKey, parseLrc, rememberLyrics } from './RoomLyrics';
import { isAndroidApp } from '../utils/androidApp';
import './KaraokeStage.css';

const STAGE_REACTIONS = [
  { label: 'Confetti', emoji: '🎉' },
  { label: 'Fire', emoji: '🔥' },
  { label: 'Heart', emoji: '💜' },
  { label: 'Sparkles', emoji: '✨' },
  { label: 'Clap', emoji: '👏' },
];

const Recorder = React.lazy(() => import('../karaoke/Recorder'));

function parseStageLyrics(lrc) {
  const offset = Number(lrc.match(/^\s*\[offset:([+-]?\d+)\]/im)?.[1] || 0);
  return parseLrc(lrc).map(line => {
    const words = timedWords(line.text, offset);
    return words ? {...line, words, text: words.map(w => w.text).join('')} : line;
  }).filter(line => line.text);
}

function findActiveLine(lines, positionMs) {
  let low = 0;
  let high = lines.length;
  while (low < high) {
    const mid = Math.floor((low + high) / 2);
    if (lines[mid].timeMs <= positionMs) low = mid + 1;
    else high = mid;
  }
  return low - 1;
}

function assignDuetPart(index) {
  const mod = index % 6;
  if (mod < 2) return 'host';
  if (mod < 4) return 'guest';
  return 'both';
}

const PART_LABEL = {
  host: 'Host',
  guest: 'Guest',
  both: 'Both',
};

function createReverbImpulse(ctx, seconds = 1.6, decay = 2.6) {
  const rate = ctx.sampleRate;
  const length = Math.floor(rate * seconds);
  const impulse = ctx.createBuffer(2, length, rate);
  for (let ch = 0; ch < 2; ch += 1) {
    const data = impulse.getChannelData(ch);
    for (let i = 0; i < length; i += 1) {
      data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / length, decay);
    }
  }
  return impulse;
}

function buildFallbackDemoLines(durationSec) {
  const totalMs = Math.max(40, durationSec || 180) * 1000;
  const cues = [
    'Press play and sing together',
    'Same song, same second, across the screen',
    'Tap any line to jump straight to that moment',
    'Use Duet Split to take turns with your friend',
    'Nudge timing with minus or plus half a second',
    'Paste any LRC lyrics below to sing offline',
    'Instrumental break · feel the rhythm',
    'Turn up the room and catch the chorus',
  ];
  const step = Math.min(7500, Math.floor((totalMs * 0.72) / cues.length));
  return cues.map((text, idx) => ({
    timeMs: idx * step,
    text,
    demo: true,
  }));
}

function normalizeSingers(participants) {
  if (Array.isArray(participants) && participants.length) {
    return participants.map((p, idx) => ({
      id: p.id || `singer-${idx}`,
      name: p.name || p.label || (idx === 0 ? 'Host' : `Guest ${idx}`),
      color: p.color || (idx % 2 === 0 ? '#d8b4fe' : '#f9a8d4'),
    }));
  }
  return [
    { id: 'host', name: 'Host', color: '#d8b4fe' },
    { id: 'guest', name: 'Guest', color: '#f9a8d4' },
  ];
}

export default function KaraokeStage({
  open,
  voiceSlot, musicVolume = .8, onMusicVolume,
  shared = false, host = false, onEnd, onSinger, onChoose, onBacking, onStep,
  queue = [], selectedId, enableAudio, saavnAvailable, onBrowse, notice, onRecover, onShareInvite, pendingJoins = [],
  onClose,
  track,
  duration = 0,
  playback,
  getSyncedPositionMs,
  canControl = false,
  onTogglePlay,
  onSeek,
  onReaction,
  participants,
  isDemo = false,
}) {
  const dialogRef = useRef(null);
  const closeRef = useRef(null);
  const returnFocusRef = useRef(null);
  const viewportRef = useRef(null);
  const activeLineRef = useRef(null);
  const swipeStartYRef = useRef(null);
  const pendingMic = useRef(null);
  const [backingError, setBackingError] = useState('');
  const micRef = useRef({ stream: null, ctx: null, raf: 0, wetGain: null, dryGain: null });
  const burstSeqRef = useRef(0);

  const [lyricsState, setLyricsState] = useState({ sig: null, lines: [], source: 'loading' });
  const [customLrc, setCustomLrc] = useState('');
  const [pasteOpen, setPasteOpen] = useState(false);
  const [stageOpen, setStageOpen] = useState(false);
  const [duetMode, setDuetMode] = useState(false);
  const [offsetMs, setOffsetMs] = useState(0);
  const [fontScale, setFontScale] = useState(1);
  const [framePos, setFramePos] = useState(0);
  const [autoScrollPaused, setAutoScrollPaused] = useState(false);
  const programmaticScrollRef = useRef(false);
  const autoScrollResumeTimerRef = useRef(null);
  // Manual scroll/click pauses auto-scroll only temporarily: it resumes
  // by itself after 4s without interaction (Sumit: clicking killed it).
  const pauseAutoScrollTemporarily = () => {
    setAutoScrollPaused(true);
    window.clearTimeout(autoScrollResumeTimerRef.current);
    autoScrollResumeTimerRef.current = window.setTimeout(() => {
      setAutoScrollPaused(false);
    }, 4000);
  };
  const resumeAutoScrollNow = () => {
    window.clearTimeout(autoScrollResumeTimerRef.current);
    setAutoScrollPaused(false);
  };
  useEffect(() => () => window.clearTimeout(autoScrollResumeTimerRef.current), []);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  // v0.3.8 expand/hide: 'expanded' fullscreen stage or 'mini' bottom panel
  // (room stays visible). Preference remembered per device.
  const [viewMode, setViewMode] = useState(() => {
    try { return localStorage.getItem('duet-karaoke-view') === 'mini' ? 'mini' : 'expanded'; } catch { return 'expanded'; }
  });
  const toggleViewMode = () => setViewMode((v) => {
    const next = v === 'mini' ? 'expanded' : 'mini';
    try { localStorage.setItem('duet-karaoke-view', next); } catch { /* ignore */ }
    return next;
  });
  // Android APK only: clean karaoke front, secondary controls in a •••
  // bottom sheet, and no expand/mini toggle at all (Sumit, 2026-12-30).
  // Website/Windows keep the exact existing layout and expand/mini.
  const androidKaraoke = isAndroidApp();
  const effectiveViewMode = androidKaraoke ? 'expanded' : viewMode;
  const [androidMenuOpen, setAndroidMenuOpen] = useState(false);
  const [barsHidden, setBarsHidden] = useState(false);
  const [barsLeaving, setBarsLeaving] = useState(false);
  const barsTimerRef = useRef(null);
  const toggleBars = () => {
    if (barsHidden) { setBarsHidden(false); return; }
    // Glide out first, then leave the layout so lyrics expand smoothly.
    setBarsLeaving(true);
    clearTimeout(barsTimerRef.current);
    barsTimerRef.current = setTimeout(() => { setBarsHidden(true); setBarsLeaving(false); }, 320);
  };
  useEffect(() => () => clearTimeout(barsTimerRef.current), []);
  useEffect(() => {
    const onKey = (event) => {
      if (event.key?.toLowerCase() !== 'h' || event.metaKey || event.ctrlKey || event.altKey) return;
      if (event.target.closest?.('input, textarea, select, [contenteditable="true"]')) return;
      toggleBars();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [barsHidden]);
  const [confirmEnd, setConfirmEnd] = useState(false);
  const [sheetTab, setSheetTab] = useState(() => {
    try { const saved = sessionStorage.getItem('duet-karaoke-sheet-tab'); return ['sing', 'sound', 'room'].includes(saved) ? saved : 'sing'; } catch { return 'sing'; }
  });
  const chooseSheetTab = (tab) => {
    setSheetTab(tab);
    try { sessionStorage.setItem('duet-karaoke-sheet-tab', tab); } catch { /* session only */ }
  };
  const [tapSyncActive, setTapSyncActive] = useState(false);
  const [tapSyncIdx, setTapSyncIdx] = useState(0);

  // Phase 2: Live Mic-Energy Analyzer & Optional Reverb Echo
  const [recordOpen, setRecordOpen] = useState(false);
  const [micOn, setMicOn] = useState(false);
  const [micEnergy, setMicEnergy] = useState(0);
  const [echoOn, setEchoOn] = useState(false);
  const [micError, setMicError] = useState('');
  const [audioMenuOpen, setAudioMenuOpen] = useState(false);
  const audioMenuRef = useRef(null);
  const audioBtnRef = useRef(null);
  const { micId: prefMicId, outputId: prefOutputId } = useAudioPrefs();
  const { inputs: soloInputs, outputs: soloOutputs, refresh: refreshSoloDevices, canSetMediaSink, canSetCtxSink, canPickOutput } = useAudioDevices(!shared && (open || audioMenuOpen), micOn);

  // Phase 3: Chorus Reactions & Confetti + Pass-the-Mic Spotlight Queue
  const [bursts, setBursts] = useState([]);
  const [singerIndex, setSingerIndex] = useState(0);
  const [claimedOrder, setClaimedOrder] = useState([]);
  const [partOverrides, setPartOverrides] = useState({});
  const [cheerCount, setCheerCount] = useState(0);
  const [peakMic, setPeakMic] = useState(0);
  const [singingStreak, setSingingStreak] = useState(0);
  const [encoreOpen, setEncoreOpen] = useState(false);
  const [shareHint, setShareHint] = useState('');
  const posterAttempt = useRef(0);
  const [posterUrl, setPosterUrl] = useState(null);
  const [posterBusy, setPosterBusy] = useState(false);
  const [posterOpen, setPosterOpen] = useState(false);

  // In-app Instrumental Finder & Preview Player
  const [instOpen, setInstOpen] = useState(false);
  const [instLoading, setInstLoading] = useState(false);
  const [instList, setInstList] = useState([]);
  const [instFilter, setInstFilter] = useState('all');
  const [previewInstId, setPreviewInstId] = useState(null);
  const [activeInst, setActiveInst] = useState(null);
  const [instPlaying, setInstPlaying] = useState(false);
  const [instProgress, setInstProgress] = useState(0);
  const [instCurrentSec, setInstCurrentSec] = useState(0);
  const [instDurationSec, setInstDurationSec] = useState(0);
  const [instRate, setInstRate] = useState(1);
  const [instPreservePitch, setInstPreservePitch] = useState(true);
  const instAudioRef = useRef(null);
  const instSigRef = useRef('');
  const pausedRoomForInstRef = useRef(false);

  const baseSingers = useMemo(() => normalizeSingers(participants), [participants]);
  const singerQueue = !shared && claimedOrder.length ? claimedOrder : baseSingers;
  const currentSinger = singerQueue[singerIndex % singerQueue.length] || baseSingers[0];

  const title = track?.title || '';
  const artist = track?.artist || '';
  const seconds = Math.round(duration || 0);
  const privateTrack = Boolean(track?.uploadId || track?.localFixtureId);
  const trackKey = JSON.stringify([selectedId, track?.id, title, artist, playback?.trackVersion]);
  const signature = !privateTrack && title && artist ? lyricsCacheKey(title, artist) : null;
  const playing = playback?.playbackState === 'playing';

  useEffect(() => {
    void applySinkId(micRef.current.ctx, prefOutputId);
    void applySinkId(instAudioRef.current, prefOutputId);
  }, [prefOutputId]);

  useEffect(() => {
    if (!audioMenuOpen) return;
    const onOutside = (e) => {
      if (!audioMenuRef.current?.contains(e.target) && !audioBtnRef.current?.contains(e.target)) {
        setAudioMenuOpen(false);
      }
    };
    const onEsc = (e) => {
      if (e.key !== 'Escape') return;
      setAudioMenuOpen(false);
      audioBtnRef.current?.focus();
    };
    document.addEventListener('pointerdown', onOutside);
    document.addEventListener('keydown', onEsc);
    return () => {
      document.removeEventListener('pointerdown', onOutside);
      document.removeEventListener('keydown', onEsc);
    };
  }, [audioMenuOpen]);

  function stopMic() {
    pendingMic.current = null;
    const state = micRef.current;
    if (state.raf) window.cancelAnimationFrame(state.raf);
    state.stream?.getTracks?.().forEach((t) => t.stop());
    if (state.ctx && state.ctx.state !== 'closed') {
      state.ctx.close().catch(() => {});
    }
    micRef.current = { stream: null, ctx: null, raf: 0, wetGain: null, dryGain: null };
    setMicOn(false);
    setEchoOn(false);
    setMicEnergy(0);
  }

  async function toggleMic(overrideMicId = undefined) {
    if (recordOpen || shared) return;
    if (micOn && overrideMicId === undefined) {
      stopMic();
      return;
    }
    if (micOn) stopMic();
    setMicError('');
    if (!navigator?.mediaDevices?.getUserMedia) {
      setMicError('Microphone not available in this browser.');
      return;
    }
    if (pendingMic.current) return;
    const request = {};
    pendingMic.current = request;
    let stream, ctx;
    try {
      const targetMic = overrideMicId !== undefined ? overrideMicId : prefMicId;
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: false,
          autoGainControl: false,
          sampleRate: { ideal: 48000 },
          channelCount: { ideal: 1 },
          ...(targetMic ? { deviceId: { ideal: targetMic } } : {}),
        },
      });
      if (pendingMic.current !== request) {
        stream.getTracks().forEach(t => t.stop());
        return;
      }
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) {
        stream.getTracks().forEach((t) => t.stop());
        setMicError('Audio meter not supported here.');
        return;
      }
      ctx = new AudioCtx();
      void applySinkId(ctx, prefOutputId);
      const source = ctx.createMediaStreamSource(stream);
      const analyser = ctx.createAnalyser();
      analyser.fftSize = 256;
      analyser.smoothingTimeConstant = 0.72;
      source.connect(analyser);

      // Prepare optional synthesized reverb echo path (muted until echoOn === true).
      // Use a compressor/limiter before destination and keep dryGain off to prevent
      // clipping and latency comb-filtering in headphones.
      const convolver = ctx.createConvolver();
      convolver.buffer = createReverbImpulse(ctx);
      const wetGain = ctx.createGain();
      const dryGain = ctx.createGain();
      wetGain.gain.value = 0;
      dryGain.gain.value = 0;
      source.connect(dryGain);
      source.connect(convolver);
      convolver.connect(wetGain);
      if (typeof ctx.createDynamicsCompressor === 'function') {
        const limiter = ctx.createDynamicsCompressor();
        if (limiter.threshold) limiter.threshold.value = -8;
        if (limiter.knee) limiter.knee.value = 12;
        if (limiter.ratio) limiter.ratio.value = 6;
        dryGain.connect(limiter);
        wetGain.connect(limiter);
        limiter.connect(ctx.destination);
      } else {
        dryGain.connect(ctx.destination);
        wetGain.connect(ctx.destination);
      }

      const data = new Uint8Array(analyser.frequencyBinCount);
      let lastUpdate = 0;
      const sample = (now) => {
        if (now - lastUpdate >= 48) {
          lastUpdate = now;
          analyser.getByteFrequencyData(data);
          let sum = 0;
          for (let i = 0; i < data.length; i += 1) sum += data[i];
          const avg = sum / data.length / 255;
          const level = Math.min(1, avg * 2.6);
          setMicEnergy(level);
          setPeakMic((prev) => (level > prev ? level : prev));
        }
        micRef.current.raf = window.requestAnimationFrame(sample);
      };

      micRef.current = {
        stream,
        ctx,
        raf: window.requestAnimationFrame(sample),
        wetGain,
        dryGain,
      };
      setMicOn(true);
    } catch {
      stream?.getTracks().forEach(t => t.stop());
      ctx?.close?.()?.catch?.(() => {});
      if (pendingMic.current === request) setMicError('Unable to start microphone. Check permission and audio settings.');
    } finally {
      if (pendingMic.current === request) pendingMic.current = null;
    }
  }

  function toggleEcho() {
    if (!micOn) return;
    const next = !echoOn;
    const { ctx, wetGain, dryGain } = micRef.current;
    if (ctx && wetGain && dryGain) {
      if (next && ctx.state === 'suspended') ctx.resume().catch(() => {});
      wetGain.gain.setTargetAtTime(next ? 0.28 : 0, ctx.currentTime, 0.04);
      dryGain.gain.setTargetAtTime(0, ctx.currentTime, 0.04);
    }
    setEchoOn(next);
  }

  function triggerBurst(emoji) {
    const isConfetti = emoji === '🎉' || emoji === '✨';
    const count = isConfetti ? 6 : 2;
    const added = Array.from({ length: count }, (_, i) => {
      const id = ++burstSeqRef.current;
      return {
        id,
        emoji: isConfetti && i % 3 === 1 ? '✨' : emoji,
        left: 14 + Math.random() * 72,
        drift: (Math.random() - 0.5) * 90,
        delay: i * 45,
        duration: 1300 + Math.random() * 550,
      };
    });
    setBursts((prev) => [...prev.slice(-20), ...added]);
    setCheerCount((c) => c + 1);
    window.setTimeout(() => {
      const ids = new Set(added.map((b) => b.id));
      setBursts((prev) => prev.filter((item) => !ids.has(item.id)));
    }, 2100);
    onReaction?.(emoji);
  }

  function passMicNext() {
    if (shared) return host && onSinger(singerQueue[1 % singerQueue.length].id);
    setSingerIndex((idx) => (idx + 1) % singerQueue.length);
  }

  function claimMicFor(singer) {
    if (shared) return host && onSinger(singer.id);
    setClaimedOrder((prev) => {
      const list = prev.length ? [...prev] : [...baseSingers];
      const existing = list.findIndex((s) => s.id === singer.id);
      if (existing >= 0) {
        const [item] = list.splice(existing, 1);
        return [item, ...list];
      }
      return [singer, ...list];
    });
    setSingerIndex(0);
    triggerBurst('🎉');
  }

  function cycleLinePart(idx, currentPart) {
    const order = ['host', 'guest', 'both'];
    const next = order[(order.indexOf(currentPart) + 1) % order.length];
    setPartOverrides((prev) => ({ ...prev, [idx]: next }));
  }

  async function openSharePoster() {
    const attempt = ++posterAttempt.current;
    setShareHint('');
    setPosterUrl(null);
    setPosterOpen(true);
    setStageOpen(false);
    setPasteOpen(false);
    setPosterBusy(true);
    const startIdx = Math.max(0, currentIdx);
    const snippet = lines.slice(startIdx, startIdx + 3).map((l) => l.text);
    const chosen = snippet.length ? snippet : ['One song. Same second.'];
    try {
      const url = await renderLyricPoster({
        title: title || 'Duet Session',
        artist: artist || 'Listening together',
        coverUrl: track?.coverImage ? coverArt(track.coverImage, 480) : null,
        lyricLines: chosen,
        singerName: currentSinger?.name,
      });
      if (posterAttempt.current === attempt) setPosterUrl(url);
    } catch {
      if (posterAttempt.current === attempt) setPosterUrl(null);
    } finally {
      if (posterAttempt.current === attempt) setPosterBusy(false);
    }
  }

  function stopInstAudio({ resumeRoom = false } = {}) {
    if (instAudioRef.current) {
      instAudioRef.current.pause();
      instAudioRef.current.src = '';
      instAudioRef.current = null;
    }
    setPreviewInstId(null);
    setInstPlaying(false);
    setInstProgress(0);
    setInstCurrentSec(0);
    setInstDurationSec(0);
    if (resumeRoom && pausedRoomForInstRef.current) {
      pausedRoomForInstRef.current = false;
      if (!playing && canControl && onTogglePlay) onTogglePlay();
    }
  }

  function exitStageInstrumental() {
    setActiveInst(null);
    stopInstAudio({ resumeRoom: true });
  }

  function toggleInstPlayback() {
    const audio = instAudioRef.current;
    if (!audio) return;
    if (audio.paused) {
      if (playing && canControl && onTogglePlay) {
        pausedRoomForInstRef.current = true;
        onTogglePlay();
      }
      audio.play()?.then(() => setInstPlaying(true)).catch(() => setInstPlaying(false));
    } else {
      audio.pause();
      setInstPlaying(false);
    }
  }

  function seekInstAudio(targetSec) {
    const audio = instAudioRef.current;
    if (!audio || !Number.isFinite(targetSec)) return;
    const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : instDurationSec;
    const clamped = Math.max(0, Math.min(dur || targetSec, targetSec));
    audio.currentTime = clamped;
    setInstCurrentSec(clamped);
    if (dur > 0) setInstProgress((clamped / dur) * 100);
  }

  function playInstAudio(item, mode = 'preview') {
    if (!item?.previewUrl) return;
    if (mode === 'preview' && previewInstId === item.id && instPlaying) {
      stopInstAudio({ resumeRoom: false });
      return;
    }
    if (mode === 'stage' && activeInst?.id === item.id && instPlaying) {
      toggleInstPlayback();
      return;
    }
    // Immediately pause the main room track so two songs NEVER overlap
    if (playing && canControl && onTogglePlay) {
      pausedRoomForInstRef.current = true;
      onTogglePlay();
    }
    stopInstAudio({ resumeRoom: false });
    try {
      const audio = new Audio(item.previewUrl);
      void applySinkId(audio, prefOutputId);
      audio.volume = mode === 'stage' ? 0.85 : 0.72;
      audio.loop = mode === 'stage';
      audio.playbackRate = instRate;
      if ('preservesPitch' in audio) audio.preservesPitch = instPreservePitch;
      if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = instPreservePitch;
      audio.onloadedmetadata = () => {
        if (Number.isFinite(audio.duration) && audio.duration > 0) {
          setInstDurationSec(audio.duration);
        } else if (item.durationSec > 0) {
          setInstDurationSec(item.durationSec);
        }
      };
      audio.ontimeupdate = () => {
        setInstCurrentSec(audio.currentTime || 0);
        const dur = Number.isFinite(audio.duration) && audio.duration > 0 ? audio.duration : (item.durationSec || 0);
        if (dur > 0) {
          setInstDurationSec(dur);
          setInstProgress((audio.currentTime / dur) * 100);
        }
      };
      audio.onended = () => {
        if (mode === 'preview') {
          setPreviewInstId(null);
          setInstPlaying(false);
          setInstProgress(0);
          setInstCurrentSec(0);
        }
      };
      instAudioRef.current = audio;
      if (item.durationSec > 0) setInstDurationSec(item.durationSec);
      if (mode === 'stage') {
        setActiveInst(item);
        setPreviewInstId(null);
        setInstOpen(false);
      } else {
        setPreviewInstId(item.id);
        setActiveInst(null);
      }
      setInstPlaying(true);
      audio.play()?.catch(() => {
        setInstPlaying(false);
        setPreviewInstId(null);
      });
    } catch {
      stopInstAudio({ resumeRoom: false });
    }
  }

  useEffect(() => {
    const audio = instAudioRef.current;
    if (!audio) return;
    audio.playbackRate = instRate;
    if ('preservesPitch' in audio) audio.preservesPitch = instPreservePitch;
    if ('webkitPreservesPitch' in audio) audio.webkitPreservesPitch = instPreservePitch;
  }, [instRate, instPreservePitch]);

  // Stop mic & instrumental audio cleanly when overlay closes or unmounts
  useEffect(() => {
    if (!open) {
      setRecordOpen(false);
      stopMic();
      stopInstAudio({ resumeRoom: true });
      setActiveInst(null);
      setInstOpen(false);
    }
    return () => {
      stopMic();
      stopInstAudio({ resumeRoom: false });
    };
  }, [open]);

  useEffect(() => {
    posterAttempt.current++;
    setPosterOpen(false);
    setPosterUrl(null);
    setCustomLrc('');
    setPartOverrides({});
    setOffsetMs(0);
    setAutoScrollPaused(false);
    setSingingStreak(0);
    setTapSyncActive(false);
    setTapSyncIdx(0);
    setInstList([]);
    setActiveInst(null);
    setBackingError('');
    pausedRoomForInstRef.current = false;
    stopInstAudio();
  }, [trackKey]);

  // Look up backing tracks only on demand.
  useEffect(() => {
    if (!open || !instOpen || privateTrack || !title || (shared && !host)) return;
    const sig = `${title.toLowerCase()}::${artist.toLowerCase()}`;
    if (instSigRef.current === sig) return;
    instSigRef.current = sig;
    let cancelled = false;
    const controller = new AbortController();
    setInstLoading(true);
    setInstFilter('all');
    fetchInstrumentalVersions({ title, artist }, controller.signal)
      .then((items) => {
        if (!cancelled) {
          setInstList(shared && !saavnAvailable ? items.filter(item => !item.id.startsWith('saavn:')) : items);
          setInstLoading(false);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setInstList([]);
          setInstLoading(false);
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
      if (instSigRef.current === sig) instSigRef.current = '';
    };
  }, [open, instOpen, title, artist, privateTrack, shared, host, saavnAvailable, trackKey]);

  // Restore focus cleanly when Karaoke Stage opens/closes
  useEffect(() => {
    if (open) {
      returnFocusRef.current = document.activeElement;
      const timer = setTimeout(() => closeRef.current?.focus(), 40);
      return () => {
        clearTimeout(timer);
        returnFocusRef.current?.focus?.();
        returnFocusRef.current = null;
      };
    }
    if (returnFocusRef.current && typeof returnFocusRef.current.focus === 'function') {
      returnFocusRef.current.focus();
      returnFocusRef.current = null;
    }
  }, [open]);

  // Lock background scroll & hide composited video boxes visually (keeps audio playing!)
  useEffect(() => {
    if (!open) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.setAttribute('data-karaoke', 'true');
    return () => {
      document.body.style.overflow = prevOverflow;
      document.documentElement.removeAttribute('data-karaoke');
    };
  }, [open]);

  // Use the same cached lyric source for every listener.
  useEffect(() => {
    if (!open || !signature) return;
    const cached = cachedLyrics(title, artist);
    if (cached) {
      setLyricsState({ sig: signature, lines: cached, source: 'live' });
      return;
    }
    if (seconds < 1 || seconds > 3600) return;
    let cancelled = false;
    const controller = new AbortController();
    setLyricsState((current) => current.sig === signature && current.lines.length
      ? current : { sig: signature, lines: [], source: 'loading' });
    setOffsetMs(0);

    async function load() {
      const backendPromise = getSyncedLyrics({ title, artist, duration: seconds }, controller.signal)
        .then((lrc) => {
          const parsed = lrc ? parseStageLyrics(lrc) : [];
          if (!parsed.length) throw new Error('empty');
          return { lines: parsed, source: 'live' };
        });

      try {
        const winner = await backendPromise;
        if (!cancelled) {
          rememberLyrics(title, artist, winner.lines);
          setLyricsState({ sig: signature, ...winner });
        }
      } catch {
        if (!cancelled) {
          const keep = cachedLyrics(title, artist);
          setLyricsState({
            sig: signature,
            lines: keep ? keep
              : isDemo ? buildFallbackDemoLines(seconds) : [],
            source: keep ? 'live' : isDemo ? 'guide' : 'empty',
          });
        }
      }
    }

    load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [open, signature, title, artist, seconds, isDemo]);

  // Keyboard controls on desktop
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event) => {
      if (event.defaultPrevented) return;
      if (event.key === 'Tab') {
        const controls = Array.from(dialogRef.current?.querySelectorAll(
          'button:not(:disabled), a[href], input:not(:disabled), select:not(:disabled), textarea:not(:disabled)'
        ) || []).filter(el => el.tabIndex >= 0 && !el.closest('[hidden]') && el.getClientRects().length);
        const first = controls[0], last = controls.at(-1);
        if (first && (!dialogRef.current.contains(document.activeElement) ||
            document.activeElement === (event.shiftKey ? first : last))) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
        return;
      }
      if (event.key === 'Escape') {
        if (shortcutsOpen) setShortcutsOpen(false);
        else if (posterOpen) setPosterOpen(false);
        else if (encoreOpen) setEncoreOpen(false);
        else if (instOpen) setInstOpen(false);
        else if (pasteOpen) setPasteOpen(false);
        else if (stageOpen) setStageOpen(false);
        else if (androidMenuOpen) setAndroidMenuOpen(false);
        else if (!androidKaraoke && viewMode === 'expanded') toggleViewMode();
        else onClose?.();
        return;
      }
      const tag = event.target?.tagName;
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey || tag === 'BUTTON' || tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (event.key === ' ') {
        if (activeInst || previewInstId) {
          event.preventDefault();
          toggleInstPlayback();
        } else if (canControl && onTogglePlay) {
          event.preventDefault();
          onTogglePlay();
        }
      } else if (event.key === '[') {
        setOffsetMs((v) => Math.max(-10000, v - 500));
      } else if (event.key === ']') {
        setOffsetMs((v) => Math.min(10000, v + 500));
      } else if (event.key.toLowerCase() === 'm') {
        void toggleMic();
      } else if (event.key.toLowerCase() === 'd') {
        setDuetMode((v) => !v);
      } else if (event.key.toLowerCase() === 'l') {
        setPasteOpen((v) => !v);
        setStageOpen(false);
      } else if (event.key === '?') {
        setShortcutsOpen((v) => !v);
      } else if (event.key === 'ArrowUp' && canControl && onSeek && lines.length) {
        event.preventDefault();
        const prevIdx = Math.max(0, currentIdx - 1);
        onSeek(Math.max(0, (lines[prevIdx].timeMs - offsetMs) / 1000));
      } else if (event.key === 'ArrowDown' && canControl && onSeek && lines.length) {
        event.preventDefault();
        const nextIdx = Math.min(lines.length - 1, currentIdx + 1);
        onSeek(Math.max(0, (lines[nextIdx].timeMs - offsetMs) / 1000));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  });

  // Smooth position tracking for line sweep progress & countdown dots
  useEffect(() => {
    if (!open) return;
    let raf = 0;
    let lastPaint = 0;

    const readPos = () => {
      if (playback && getSyncedPositionMs) return Number(getSyncedPositionMs(playback)) || 0;
      return 0;
    };

    setFramePos(readPos());
    if (!playing || androidMenuOpen) return; // sheet open: freeze stage visuals

    const tick = (now) => {
      // Android: 10fps position updates (was ~30) — each update re-renders
      // the whole stage and was starving playback/sheet scrolling.
      const interval = androidKaraoke ? 100 : 32;
      if (now - lastPaint >= interval) {
        lastPaint = now;
        setFramePos((prev) => {
          const next = readPos();
          return Math.abs(next - prev) >= 40 ? next : prev;
        });
      }
      raf = window.requestAnimationFrame(tick);
    };
    raf = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(raf);
  }, [open, playing, playback, getSyncedPositionMs, androidMenuOpen]);

  const parsedCustom = useMemo(() => {
    if (!customLrc.trim()) return null;
    const parsed = parseStageLyrics(customLrc);
    return parsed.length ? parsed : null;
  }, [customLrc]);

  const plainSyncLines = useMemo(() => {
    return customLrc
      .split(/\r?\n/)
      .map((line) => line.replace(/^\s*(?:\[\d{1,3}:[0-5]\d(?:\.\d{1,3})?\])+\s*/, '').trim())
      .filter(Boolean);
  }, [customLrc]);

  function stampTapSyncLine() {
    if (!plainSyncLines.length || tapSyncIdx >= plainSyncLines.length) return;
    const posMs = Math.max(0, usingInstControls ? Math.round(instCurrentSec * 1000) : Math.round(framePos));
    const mins = String(Math.floor(posMs / 60000)).padStart(2, '0');
    const secs = String(Math.floor((posMs % 60000) / 1000)).padStart(2, '0');
    const cs = String(Math.floor((posMs % 1000) / 10)).padStart(2, '0');
    const stamped = `[${mins}:${secs}.${cs}] ${plainSyncLines[tapSyncIdx]}`;
    const rawLines = customLrc.split(/\r?\n/);
    let seen = 0;
    const nextRaw = rawLines.map((line) => {
      const stripped = line.replace(/^\s*(?:\[\d{1,3}:[0-5]\d(?:\.\d{1,3})?\])+\s*/, '').trim();
      if (!stripped) return line;
      if (seen === tapSyncIdx) {
        seen += 1;
        return stamped;
      }
      seen += 1;
      return line;
    });
    setCustomLrc(nextRaw.join('\n'));
    const nextIdx = tapSyncIdx + 1;
    if (nextIdx >= plainSyncLines.length) {
      setTapSyncActive(false);
      setTapSyncIdx(0);
    } else {
      setTapSyncIdx(nextIdx);
    }
  }

  const lines = parsedCustom || (lyricsState.sig === signature ? lyricsState.lines : []);
  // Android: tracks with no lyric lookup (private/upload or bad duration)
  // must reach the empty state instead of "Tuning synced lyrics…" forever.
  const source = parsedCustom ? 'custom'
    : androidKaraoke && (!signature || seconds < 1 || seconds > 3600) ? 'empty'
    : lyricsState.source;

  const adjustedPosMs = Math.max(0, framePos + offsetMs);
  const currentIdx = lines.length ? findActiveLine(lines, adjustedPosMs) : -1;

  useEffect(() => {
    if (!open || !micOn || !playing) return;
    if (micEnergy > 0.14) {
      setSingingStreak((s) => s + 1);
    }
  }, [open, micOn, playing, currentIdx, micEnergy > 0.14]);

  const activeStart = currentIdx >= 0 ? lines[currentIdx].timeMs : 0;
  const nextStart = currentIdx + 1 < lines.length
    ? lines[currentIdx + 1].timeMs
    : Math.max(activeStart + 4000, (seconds || 180) * 1000);
  const lineDuration = Math.max(300, nextStart - activeStart);
  // Long LRC gaps (instrumental breaks) kept one line "current" for
  // 10s+ with the fill crawling — looked stuck (1.0.5 video 1:49-2:00).
  // The line stays current until the next timestamp (correct), but the
  // sweep finishes within 8s and countdown dots cover the wait.
  const sweepRaw = currentIdx >= 0
    ? Math.max(0, Math.min(100, ((adjustedPosMs - activeStart) / Math.min(lineDuration, 8000)) * 100))
    : 0;
  // Android: quantize fill to 2% steps so background-clip:text does not
  // repaint the gradient on every 100ms tick.
  const sweepPct = androidKaraoke ? Math.round(sweepRaw / 2) * 2 : sweepRaw;

  const msUntilNext = currentIdx + 1 < lines.length ? lines[currentIdx + 1].timeMs - adjustedPosMs : Infinity;
  const isIntro = currentIdx < 0 && lines.length > 0 && lines[0].timeMs > 2500;
  const showCountdown =
    playing &&
    ((isIntro && msUntilNext <= 3800 && msUntilNext > 0) ||
      (!isIntro && lineDuration >= 5000 && msUntilNext <= 3400 && msUntilNext > 0));
  const countdownStep = showCountdown ? Math.max(1, Math.min(3, Math.ceil(msUntilNext / 1000))) : 0;

  useEffect(() => {
    if (!open || autoScrollPaused || !activeLineRef.current || !viewportRef.current) return;
    const node = activeLineRef.current;
    const container = viewportRef.current;
    const targetTop = node.offsetTop - Math.max(0, (container.clientHeight - node.offsetHeight) / 2);
    programmaticScrollRef.current = true;
    container.scrollTo({
      top: Math.max(0, targetTop),
      behavior: 'smooth',
    });
    const timer = window.setTimeout(() => { programmaticScrollRef.current = false; }, 1600);
    return () => window.clearTimeout(timer);
  }, [open, autoScrollPaused, currentIdx, fontScale, lines.length]);

  const filteredInstrumentals = useMemo(() => {
    if (instFilter === 'all') return instList;
    return instList.filter((item) => item.type === instFilter);
  }, [instList, instFilter]);

  const instTypeCounts = useMemo(() => {
    const counts = { all: instList.length };
    for (const item of instList) {
      counts[item.type] = (counts[item.type] || 0) + 1;
    }
    return counts;
  }, [instList]);

  if (!open) return null;

  const usingInstControls = Boolean((activeInst || previewInstId) && instAudioRef.current);
  const controlPlaying = usingInstControls ? instPlaying : playing;
  const controlPosSec = usingInstControls ? Math.floor(instCurrentSec) : Math.floor(framePos / 1000);
  const controlDurSec = usingInstControls ? Math.max(1, Math.round(instDurationSec || seconds || 1)) : Math.max(1, seconds);
  const controlProgressPct = usingInstControls
    ? Math.max(0, Math.min(100, instProgress))
    : (seconds > 0 ? Math.max(0, Math.min(100, (framePos / (seconds * 1000)) * 100)) : 0);
  const canControlDock = usingInstControls || (canControl && Boolean(onTogglePlay));
  const canSeekDock = usingInstControls || (canControl && Boolean(onSeek));
  const progressPct = controlProgressPct;
  const instrumentalQuery = encodeURIComponent(`${title} ${artist} karaoke instrumental`.trim());
  const sourceBadge =
    source === 'custom' ? 'Custom LRC'
      : source === 'live' ? 'Synced lyrics'
      : source === 'guide' ? 'Demo mode'
      : source === 'loading' ? 'Loading…'
      : 'No synced lyrics';

  const topbarChips = (<>
          <button type="button" className="karaoke-action-chip" aria-label="Record a take"
            aria-expanded={recordOpen} onClick={() => {
              if (recordOpen) { dialogRef.current?.querySelector('.take-desk button')?.focus(); return; }
              stopMic();
              setStageOpen(false); setInstOpen(false); setPasteOpen(false); setPosterOpen(false);
              setRecordOpen(true); setAndroidMenuOpen(false);
            }}>
            <svg width="18" height="18" viewBox="0 0 18 18" aria-hidden="true"><circle cx="9" cy="9" r="8" fill="none" stroke="#ff9cb5"/><circle cx="9" cy="9" r="5" fill="#ff6488"/></svg>
            <span>Record</span>
          </button>
          <span className="karaoke-source-pill" data-source={source}>
            <i aria-hidden="true" />
            {sourceBadge}
          </span>
          <button
            type="button"
            className="karaoke-action-chip"
            aria-label="Share lyric poster card"
            onClick={() => { setAndroidMenuOpen(false); void openSharePoster(); }}
          >
            <Share2 size={15} aria-hidden="true" />
            <span>Share</span>
          </button>
          <button
            type="button"
            className="karaoke-action-chip"
            aria-label="Open Pass the Mic stage queue"
            aria-expanded={stageOpen}
            onClick={() => { setAndroidMenuOpen(false); setStageOpen((v) => !v); setPasteOpen(false); setPosterOpen(false); }}
          >
            <Users size={15} aria-hidden="true" />
            <span>Stage</span>
          </button>
          <button
            type="button"
            className="karaoke-action-chip"
            hidden={privateTrack || (shared && !host)}
            disabled={privateTrack || (shared && !host)}
            aria-label="Open instrumental versions"
            aria-expanded={instOpen}
            onClick={() => { setAndroidMenuOpen(false); setInstOpen((v) => !v); setStageOpen(false); setPasteOpen(false); setPosterOpen(false); }}
          >
            <ListMusic size={16} aria-hidden="true" />
            <span>Instrumental</span>
            {instList.length > 0 && <b className="karaoke-inst-badge">{instList.length}</b>}
          </button>
          <button
            type="button"
            className="karaoke-action-chip karaoke-shortcuts-btn"
            aria-label="Keyboard shortcuts"
            aria-expanded={shortcutsOpen}
            onClick={() => { setAndroidMenuOpen(false); setShortcutsOpen((v) => !v); }}
          >
            <HelpCircle size={15} aria-hidden="true" />
            <span>Keys</span>
          </button>
  </>);

  const roomControls = shared ? (
        <div className="karaoke-room-controls">
          {notice && <div role="status" className="karaoke-room-notice">
            {notice}
            {onRecover && <button type="button" onClick={onRecover}>Reload player</button>}
          </div>}
          <div className="stage-bar-group stage-bar-voice">
            {voiceSlot ? <div ref={voiceSlot} className="stage-voice-slot" /> : <small>Room voice unavailable</small>}
            {onMusicVolume && <div className="stage-music">
              <button type="button" title="Restore backing volume" onClick={() => { enableAudio?.(); onMusicVolume(.8); }}>
                <Volume2 size={15}/><span>{musicVolume > 0 ? 'Music ' + Math.round(musicVolume*100) + '%' : 'Unmute'}</span>
              </button>
              <input type="range" aria-label="Backing music volume" value={Math.round(musicVolume*100)}
                onChange={e=>onMusicVolume(Number(e.target.value)/100)} min="0" max="100"/>
            </div>}
            {enableAudio && <button type="button" className="stage-enable-audio" onClick={enableAudio}>Enable sound</button>}
          </div>

          <div className="stage-bar-group stage-bar-song">
            {!playing && track && (host && canControl && onTogglePlay
              ? <button type="button" className="stage-start" onClick={onTogglePlay}>Play backing</button>
              : <span className="stage-waiting-label">Waiting for host</span>)}
            {host ? <>
              <button type="button" className="stage-step-btn" disabled={!canControl || queue.length < 2} onClick={() => onStep(-1)} aria-label="Previous song">&lsaquo;</button>
              <select aria-label="Choose karaoke song" disabled={!canControl || !queue.length}
                value={selectedId ?? ''} onChange={e => onChoose(e.target.value)}>
                {!selectedId && <option value="">Add songs in the room</option>}
                {queue.map(q => <option key={q.queueItemId} value={q.queueItemId}>{q.track.title} / {q.track.artist}</option>)}
              </select>
              <button type="button" className="stage-step-btn" disabled={!canControl || queue.length < 2} onClick={() => onStep(1)} aria-label="Next song">&rsaquo;</button>
            </> : <span className="stage-waiting-label">Following the host</span>}
          </div>

          {host && (
            <div className="stage-bar-group stage-bar-actions">
              {onBrowse && <button type="button" className="stage-add-btn" onClick={onBrowse} disabled={!canControl}>Add song</button>}
              <button type="button" className="stage-end-btn" onClick={onEnd} disabled={!canControl}>End for all</button>
            </div>
          )}
        </div>
  ) : null;

  const micCluster = (
        <div className="karaoke-mic-cluster">
          {micOn && singingStreak > 0 && (
            <span className="karaoke-streak-pill" title="Live singing streak">
              <Flame size={13} aria-hidden="true" />
              <span>{singingStreak}</span>
            </span>
          )}
          {activeInst && instPlaying && (
            <button
              type="button"
              className="karaoke-mini-pill karaoke-active-inst-pill"
              aria-label={`Stop instrumental ${activeInst.title}`}
              onClick={() => { stopInstAudio(); setActiveInst(null); }}
            >
              <Volume2 size={13} aria-hidden="true" />
              <span>{activeInst.typeLabel}</span>
              <Square size={10} fill="currentColor" aria-hidden="true" />
            </button>
          )}
          {!shared && (
            <button
              ref={audioBtnRef}
              type="button"
              className="karaoke-mini-pill stage-audio-btn"
              aria-expanded={audioMenuOpen}
              aria-label="Choose speaker and microphone"
              onClick={() => {
                setAudioMenuOpen(v => {
                  const next = !v;
                  if (next) void refreshSoloDevices();
                  return next;
                });
              }}
            >
              <Volume2 size={13} aria-hidden="true" />
              <span>Speaker &amp; Mic</span>
            </button>
          )}
          {!shared && audioMenuOpen && createPortal(
            <div
              className="stage-audio-backdrop"
              onPointerDown={(e) => { if (e.target === e.currentTarget) setAudioMenuOpen(false); }}
            >
              <div ref={audioMenuRef} className="stage-audio-popover" role="dialog" aria-modal={effectiveViewMode === "expanded"} aria-label="Speaker and microphone settings">
                <div className="stage-audio-head">
                  <div>
                    <strong>Speaker &amp; Mic</strong>
                    <span className="room-voice-status" data-state={micOn ? 'live' : 'off'}>{micOn ? 'Mic on' : 'Solo'}</span>
                  </div>
                  <button type="button" className="stage-audio-close" aria-label="Close speaker and mic settings" onClick={() => setAudioMenuOpen(false)}>
                    <X size={16} aria-hidden="true" />
                  </button>
                </div>
                <div className="room-voice-output room-voice-card">
                  <div className="room-voice-card-head">
                    <h3><Volume2 size={15} aria-hidden="true" /> Speaker (output)</h3>
                  </div>
                  {soloOutputs.length > 0 && (canSetMediaSink || canSetCtxSink) ? (
                    <select
                      aria-label="Audio output device"
                      value={prefOutputId}
                      onChange={(e) => setPreferredOutputId(e.target.value)}
                    >
                      <option value="">System default speaker</option>
                      {soloOutputs.map((d, i) => (
                        <option key={d.deviceId} value={d.deviceId}>{formatOutputOptionLabel(d, i)}</option>
                      ))}
                    </select>
                  ) : (
                    !canPickOutput && <small className="room-voice-note">To switch speakers, use your device’s audio controls.</small>
                  )}
                  {(() => {
                    const selOut = soloOutputs.find(d => d.deviceId === prefOutputId);
                    const stereoOut = selOut && isBluetoothHandsFreeLabel(selOut.label) ? pickPreferredStereoOutput(soloOutputs) : null;
                    return stereoOut ? (
                      <button type="button" className="room-voice-fix-btn" onClick={() => setPreferredOutputId(stereoOut.deviceId)}>
                        <AlertTriangle size={14} aria-hidden="true" />
                        <span>Switch to Stereo · {stereoOut.label || 'Headphones'}</span>
                      </button>
                    ) : null;
                  })()}
                  {canPickOutput && (
                    <button
                      type="button"
                      className="room-button"
                      onClick={async () => {
                        try {
                          const device = await navigator.mediaDevices.selectAudioOutput();
                          if (device?.deviceId) setPreferredOutputId(device.deviceId);
                          void refreshSoloDevices();
                        } catch { /* User dismissed picker. */ }
                      }}
                    >
                      Choose speaker
                    </button>
                  )}
                </div>
                <div className="room-voice-mic-picker room-voice-card">
                  <div className="room-voice-card-head">
                    <label htmlFor="solo-karaoke-mic"><Mic size={15} aria-hidden="true" /> Microphone</label>
                    <button type="button" className="room-voice-refresh" aria-label="Refresh audio devices" onClick={() => void refreshSoloDevices()}>
                      <RefreshCw size={12} aria-hidden="true" />
                      <span>Refresh</span>
                    </button>
                  </div>
                  {soloInputs.length > 0 ? (
                    <select
                      id="solo-karaoke-mic"
                      aria-label="Microphone input device"
                      value={prefMicId}
                      onChange={(e) => {
                        const next = e.target.value;
                        setPreferredMicId(next);
                        if (micOn) void toggleMic(next);
                      }}
                    >
                      <option value="">Default microphone</option>
                      {soloInputs.map((d, i) => (
                        <option key={d.deviceId} value={d.deviceId}>{formatMicOptionLabel(d, i)}</option>
                      ))}
                    </select>
                  ) : (
                    <small className="room-voice-note">Turn on Mic meter or allow permission, then tap Refresh.</small>
                  )}
                  <small className="room-voice-note">With Bluetooth headphones, use your laptop or USB mic so music stays crisp stereo.</small>
                </div>
              </div>
            </div>,
            document.body
          )}
          {!shared && <button
            type="button"
            className="karaoke-mini-pill"
            disabled={recordOpen} aria-pressed={micOn}
            aria-label={micOn ? 'Turn off live microphone pulse' : 'Turn on live microphone pulse'}
            onClick={() => void toggleMic()}
          >
            {micOn ? <Mic size={14} aria-hidden="true" /> : <MicOff size={14} aria-hidden="true" />}
            <span>{micOn ? 'Mic meter on' : 'Mic meter'}</span>
          </button>}
          {micOn && (
            <button
              type="button"
              className="karaoke-mini-pill"
              aria-pressed={echoOn}
              aria-label={echoOn ? 'Turn off vocal echo reverb' : 'Turn on vocal echo reverb (use headphones)'}
              onClick={toggleEcho}
            >
              <Sparkles size={13} aria-hidden="true" />
              <span>{echoOn ? 'Echo on' : 'Echo'}</span>
            </button>
          )}
        </div>
  );

  return (
    <div
      ref={dialogRef}
      className={`${androidKaraoke ? "karaoke-stage karaoke-android" : "karaoke-stage"}${barsHidden ? " karaoke-bars-hidden" : ""}${barsLeaving ? " karaoke-bars-leaving" : ""}`}
      role="dialog"
      aria-modal={effectiveViewMode === "expanded"}
      aria-labelledby="karaoke-stage-title"
      data-shared={shared}
      data-view={effectiveViewMode}
      data-playing={playing}
      data-mic={micOn}
      style={{ '--mic-energy': micOn && !androidMenuOpen ? micEnergy.toFixed(3) : '0' }}
    >
      {recordOpen && <React.Suspense fallback={<aside className="take-desk">Opening recorder…</aside>}>
        <Recorder key={trackKey} impulse={createReverbImpulse} roomPlaying={playing || instPlaying}
          close={() => setRecordOpen(false)} />
      </React.Suspense>}
      <StageLight
        title={title}
        art={track?.coverImage ? coverArt(track.coverImage, 480) : null}
        position={usingInstControls ? instCurrentSec * 1000 : framePos}
        playing={controlPlaying && !androidMenuOpen}
        micEnergy={micOn && !androidMenuOpen ? micEnergy : 0}
      />
      {/* Living blurred album art backdrop */}
      {track?.coverImage && (
        <img className="karaoke-backdrop-art" src={coverArt(track.coverImage, 480)} alt="" aria-hidden="true" />
      )}
      <div className="karaoke-backdrop-veil" aria-hidden="true" />

      {/* Floating chorus confetti & emoji reactions layer */}
      <div className="karaoke-burst-layer" aria-hidden="true">
        {bursts.map((b) => (
          <span
            key={b.id}
            className="karaoke-burst-item"
            style={{
              left: `${b.left}%`,
              '--burst-drift': `${b.drift}px`,
              animationDelay: `${b.delay}ms`,
              animationDuration: `${b.duration}ms`,
            }}
          >
            {b.emoji}
          </span>
        ))}
      </div>

      {/* Header bar (supports mobile swipe-down to close) */}
      <header
        className="karaoke-topbar"
        onTouchStart={(e) => { swipeStartYRef.current = e.touches?.[0]?.clientY ?? null; }}
        onTouchEnd={(e) => {
          const startY = swipeStartYRef.current;
          const endY = e.changedTouches?.[0]?.clientY;
          swipeStartYRef.current = null;
          if (startY != null && endY != null && endY - startY > 70) {
            if (instOpen) setInstOpen(false);
            else if (stageOpen) setStageOpen(false);
            else if (pasteOpen) setPasteOpen(false);
            else onClose?.();
          }
        }}
      >
        <div className="karaoke-track-chip">
          {track?.coverImage ? (
            <img src={coverArt(track.coverImage, 480)} alt="" width="44" height="44" />
          ) : (
            <span className="karaoke-cover-fallback" aria-hidden="true"><MicVocal size={18} /></span>
          )}
          <div className="karaoke-track-meta">
            <h2 id="karaoke-stage-title">{title || 'Karaoke Stage'}</h2>
            <p>{artist || 'Duet room'}</p>
          </div>
        </div>

        <div className="karaoke-topbar-actions">
          {!androidKaraoke && topbarChips}
          <div className="karaoke-topbar-window">
            {androidKaraoke && (
              <button
                type="button"
                className="karaoke-action-chip karaoke-android-menu-btn"
                aria-label="Karaoke controls"
                aria-expanded={androidMenuOpen}
                onClick={() => setAndroidMenuOpen((v) => !v)}
              >
                <MoreHorizontal size={18} aria-hidden="true" />
              </button>
            )}
            {!androidKaraoke && (
            <button
              type="button"
              className="karaoke-action-chip"
              aria-label={viewMode === 'mini' ? 'Expand karaoke' : 'Hide karaoke to mini panel'}
              aria-expanded={viewMode === 'expanded'}
              title={viewMode === 'mini' ? 'Expand karaoke' : 'Mini karaoke (Esc)'}
              onClick={toggleViewMode}
            >
              {viewMode === 'mini' ? <Maximize2 size={15} aria-hidden="true" /> : <Minimize2 size={15} aria-hidden="true" />}
              <span>{viewMode === 'mini' ? 'Expand' : 'Mini'}</span>
            </button>
            )}

            <button
              type="button"
              className="karaoke-action-chip karaoke-hide-bar-btn"
              aria-label={barsHidden ? 'Show karaoke bars' : 'Hide karaoke bars'}
              aria-pressed={barsHidden}
              title={barsHidden ? 'Show bars' : 'Hide bars'}
              onClick={toggleBars}
            >
              {barsHidden ? <Eye size={15} aria-hidden="true" /> : <EyeOff size={15} aria-hidden="true" />}
              <span>{barsHidden ? 'Show bar' : 'Hide bar'}</span>
            </button>
            <button
              ref={closeRef}
              type="button"
              className="karaoke-close-btn"
              aria-label={shared ? 'Minimize karaoke' : 'Close Karaoke mode'}
              onClick={onClose}
            >
              {shared ? <Minus size={20} aria-hidden="true" /> : <X size={20} aria-hidden="true" />}
            </button>
          </div>
        </div>
      </header>
      {barsHidden && (
        <button type="button" className="karaoke-show-bar-btn" aria-label="Show karaoke bars"
          title="Show bars (H)" onClick={() => setBarsHidden(false)}>
          <Eye size={16} aria-hidden="true" /><span>Show bar</span>
        </button>
      )}
      {shortcutsOpen && (
        <div className="karaoke-shortcuts-popover" role="dialog" aria-label="Karaoke keyboard shortcuts">
          <div className="karaoke-paste-head">
            <strong>Keyboard shortcuts</strong>
            <button type="button" aria-label="Close shortcuts" onClick={() => setShortcutsOpen(false)}><X size={15} /></button>
          </div>
          <ul className="karaoke-shortcuts-list">
            <li><kbd>Space</kbd><span>Play / Pause</span></li>
            <li><kbd>[</kbd> <kbd>]</kbd><span>Lyric timing −0.5s / +0.5s</span></li>
            <li><kbd>↑</kbd> <kbd>↓</kbd><span>Jump previous / next line</span></li>
            <li><kbd>D</kbd><span>Toggle Duet / Solo split</span></li>
            <li><kbd>M</kbd><span>Toggle Mic meter</span></li>
            <li><kbd>L</kbd><span>Open LRC &amp; Tap-to-Sync</span></li>
            <li><kbd>Esc</kbd><span>Close drawer or stage</span></li>
          </ul>
        </div>
      )}
      {!androidKaraoke && roomControls}
      {androidKaraoke && shared && notice && (
        <div role="status" className="karaoke-room-notice karaoke-android-notice">
          {notice}
          {onRecover && <button type="button" onClick={onRecover}>Reload player</button>}
        </div>
      )}
      {/* Slim On-Stage Spotlight & Live Mic Meter strip */}
      <div className="karaoke-stage-strip">
        <div className="karaoke-spotlight-pill">
          <span
            className="karaoke-singer-dot"
            style={{ '--singer-color': currentSinger.color }}
            aria-hidden="true"
          />
          <span className="karaoke-spotlight-copy">
            <small>On stage</small>
            <strong>{currentSinger.name}</strong>
          </span>
          {micOn && (
            <span className="karaoke-mic-bars" aria-hidden="true">
              {[0.55, 0.92, 1.0, 0.78, 0.48].map((mult, i) => (
                <i key={i} style={{ transform: `scaleY(${Math.max(0.18, Math.min(1, micEnergy * mult + 0.14)).toFixed(2)})` }} />
              ))}
            </span>
          )}
          <button
            type="button"
            className="karaoke-mini-btn"
            aria-label="Pass the mic to next singer"
            disabled={shared && (!host || !canControl || singerQueue.length < 2)} onClick={passMicNext}
          >
            <SkipForward size={13} aria-hidden="true" />
            <span>Pass</span>
          </button>
        </div>

        {duetMode && (
          <div className="karaoke-duet-legend" aria-label="Duet parts legend">
            <span className="karaoke-part-tag" data-part="host">{baseSingers[0]?.name || PART_LABEL.host}</span>
            <span className="karaoke-part-tag" data-part="guest">{baseSingers[1]?.name || PART_LABEL.guest}</span>
            <span className="karaoke-part-tag" data-part="both">{PART_LABEL.both}</span>
          </div>
        )}

        {!androidKaraoke && micCluster}
      </div>

      {activeInst && instPlaying && (
        <p className="karaoke-mic-notice" role="status">
          Playing {activeInst.typeLabel.toLowerCase()} backing track on your device
        </p>
      )}
      {micError && (
        <p className="karaoke-mic-notice" role="status">{micError}</p>
      )}
      {echoOn && (
        <p className="karaoke-mic-notice" role="status">Echo enabled — wear headphones to avoid feedback.</p>
      )}

      {/* Main full-screen lyric stage */}
      <div
        ref={viewportRef}
        className="karaoke-viewport"
        style={{ '--karaoke-scale': fontScale }}
        onScroll={() => {
          if (!programmaticScrollRef.current && lines.length && playing) {
            pauseAutoScrollTemporarily();
          }
        }}
      >
        {autoScrollPaused && currentIdx >= 0 && (
          <button
            type="button"
            className="karaoke-scroll-resume"
            onClick={() => {
              resumeAutoScrollNow();
              if (activeLineRef.current && viewportRef.current) {
                const node = activeLineRef.current;
                const container = viewportRef.current;
                const targetTop = node.offsetTop - Math.max(0, (container.clientHeight - node.offsetHeight) / 2);
                programmaticScrollRef.current = true;
                container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
                window.setTimeout(() => { programmaticScrollRef.current = false; }, 450);
              }
            }}
          >
            Back to current line
          </button>
        )}
        {source === 'loading' && !lines.length ? (
          <div className="karaoke-empty">
            <div className="karaoke-spinner" aria-hidden="true" />
            <p>Tuning synced lyrics…</p>
          </div>
        ) : !lines.length ? (
          <div className="karaoke-empty">
            <MicVocal size={38} aria-hidden="true" />
            <h3>No synced lyrics yet</h3>
            <p>Search for an instrumental track on YouTube or paste your own LRC timestamps to sing along.</p>
            <button type="button" className="karaoke-pill-cta" onClick={() => setPasteOpen(true)}>
              <ClipboardPaste size={16} aria-hidden="true" /> Paste LRC lyrics
            </button>
          </div>
        ) : (
          <>
            <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
              {currentIdx >= 0 ? lines[currentIdx]?.text || '' : ''}
            </div>
            <ol
              className="karaoke-lines"
              onKeyDown={(event) => {
                if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(event.key)) return;
                const btns = Array.from(event.currentTarget.querySelectorAll('.karaoke-line-btn:not(:disabled)'));
                const i = btns.indexOf(document.activeElement);
                if (i < 0 || !btns.length) return;
                event.preventDefault();
                const nextIdx = event.key === 'Home' ? 0
                  : event.key === 'End' ? btns.length - 1
                    : event.key === 'ArrowDown' ? Math.min(btns.length - 1, i + 1)
                      : Math.max(0, i - 1);
                btns[nextIdx]?.focus();
              }}
            >
              {showCountdown && (
                <li className="karaoke-countdown-wrap" aria-hidden="true">
                  {lines[currentIdx + 1]?.text && (
                    <div className="karaoke-next-cue">
                      <span>Up next in {countdownStep}s</span>
                      <strong>{lines[currentIdx + 1].text}</strong>
                    </div>
                  )}
                  <div className="karaoke-countdown">
                    {[3, 2, 1].map((n) => (
                      <span key={n} data-lit={countdownStep >= n} />
                    ))}
                  </div>
                </li>
              )}
              {lines.map((line, idx) => {
                const isCurrent = idx === currentIdx;
                const isPast = idx < currentIdx;
                const isTabStop = isCurrent || (currentIdx < 0 && idx === 0);
                const part = duetMode ? (partOverrides[idx] || assignDuetPart(idx)) : null;
                const partLabel = part === 'host'
                  ? (baseSingers[0]?.name || PART_LABEL.host)
                  : part === 'guest'
                    ? (baseSingers[1]?.name || PART_LABEL.guest)
                    : PART_LABEL[part];
                return (
                  <li
                    key={`${line.timeMs}:${idx}`}
                    ref={isCurrent ? activeLineRef : null}
                    className="karaoke-line"
                    data-current={isCurrent || undefined}
                    data-past={isPast || undefined}
                    data-part={part || undefined}
                    style={isCurrent ? { '--karaoke-fill': `${sweepPct}%` } : undefined}
                  >
                    {part && (isCurrent || idx === currentIdx + 1) && (
                      <button
                        type="button"
                        className="karaoke-part-tag"
                        data-part={part}
                        aria-label={`Part: ${partLabel}. Tap to change singer.`}
                        onClick={() => cycleLinePart(idx, part)}
                      >
                        {partLabel}
                      </button>
                    )}
                    <button
                      type="button"
                      className="karaoke-line-btn"
                      tabIndex={isTabStop ? 0 : -1}
                      disabled={!canControl || !onSeek}
                      aria-current={isCurrent ? 'true' : undefined}
                      onClick={() => { resumeAutoScrollNow(); onSeek?.(Math.max(0, (line.timeMs - offsetMs) / 1000)); }}
                    >
                      <span className="karaoke-line-text">{isCurrent && line.words
                        ? line.words.map((word,i) => <span key={i} style={{ WebkitTextFillColor: adjustedPosMs >= word.ms ? '#fff' : '#ac99bd' }}>{word.text}</span>)
                        : line.text}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </>
        )}
      </div>

      {/* Pass-the-Mic Stage Queue Drawer */}
      {stageOpen && (
        <div className="karaoke-stage-drawer" role="region" aria-label="Pass the Mic queue">
          <div className="karaoke-paste-head">
            <strong>Pass the Mic queue</strong>
            <button type="button" aria-label="Close stage queue" onClick={() => setStageOpen(false)}><X size={16} /></button>
          </div>
          <ul className="karaoke-singer-list">
            {singerQueue.map((singer, idx) => {
              const active = singer.id === currentSinger.id;
              return (
                <li key={singer.id} data-active={active || undefined}>
                  <span className="karaoke-singer-swatch" style={{ background: singer.color }} aria-hidden="true" />
                  <span className="karaoke-singer-name">
                    <strong>{singer.name}</strong>
                    <small>{active ? 'Singing now' : idx === (singerIndex + 1) % singerQueue.length ? 'Up next' : 'Waiting'}</small>
                  </span>
                  {!active && (
                    <button type="button" className="karaoke-claim-btn" disabled={shared && (!host || !canControl)} onClick={() => claimMicFor(singer)}>
                      Spotlight
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
          <div className="karaoke-paste-actions">
            <button type="button" onClick={() => { setStageOpen(false); setEncoreOpen(true); triggerBurst('🎉'); }}>
              <Trophy size={14} aria-hidden="true" /> Encore card
            </button>
            <button type="button" data-primary="true" disabled={shared && (!host || !canControl || singerQueue.length < 2)} onClick={passMicNext}>
              <SkipForward size={14} aria-hidden="true" /> Next singer
            </button>
          </div>
        </div>
      )}

      {/* In-App Instrumental Versions Drawer */}
      {instOpen && !privateTrack && (!shared || host) && (
        <div className="karaoke-inst-drawer" role="dialog" aria-label="Instrumental versions">
          <div className="karaoke-paste-head">
            <div>
              <strong>Instrumental versions</strong>
              <small className="karaoke-inst-sub">Free full-length streams · no subscription needed</small>
            </div>
            <button type="button" aria-label="Close instrumental list" onClick={() => setInstOpen(false)}><X size={16} /></button>
          </div>

          {backingError && <p role="alert">{backingError}</p>}
          <div className="karaoke-inst-filters" role="group" aria-label="Filter by instrumental type">
            {INSTRUMENTAL_TYPES.map((t) => {
              const count = instTypeCounts[t.id] || 0;
              if (t.id !== 'all' && count === 0) return null;
              return (
                <button
                  key={t.id}
                  type="button"
                  className="karaoke-inst-chip"
                  aria-pressed={instFilter === t.id}
                  onClick={() => setInstFilter(t.id)}
                >
                  {t.label} <span>{count}</span>
                </button>
              );
            })}
          </div>

          <div className="karaoke-inst-list">
            {instLoading ? (
              <div className="karaoke-inst-empty">
                <div className="karaoke-spinner" aria-hidden="true" />
                <p>Finding karaoke, piano &amp; acoustic versions…</p>
              </div>
            ) : !filteredInstrumentals.length ? (
              <div className="karaoke-inst-empty">
                <p>No playable instrumental previews found for this filter yet.</p>
              </div>
            ) : (
              filteredInstrumentals.map((item) => {
                const isPreviewing = previewInstId === item.id && instPlaying;
                const isStageActive = activeInst?.id === item.id && instPlaying;
                return (
                  <article className="karaoke-inst-row" key={item.id} data-playing={isPreviewing || isStageActive || undefined}>
                    {item.coverImage ? (
                      <img src={item.coverImage} alt="" width="46" height="46" loading="lazy" />
                    ) : (
                      <span className="karaoke-inst-thumb-fallback" aria-hidden="true"><ListMusic size={18} /></span>
                    )}
                    <div className="karaoke-inst-meta">
                      <strong>{item.title}</strong>
                      <small>{item.artist}{item.durationSec ? ` · ${formatTime(item.durationSec)}` : ''}</small>
                      <span className="karaoke-inst-type" data-type={item.type}>{item.typeLabel}</span>
                    </div>
                    <div className="karaoke-inst-actions">
                      {!shared && <button
                        type="button"
                        className="karaoke-inst-btn"
                        aria-label={isPreviewing ? `Stop preview of ${item.title}` : `Preview ${item.title}`}
                        aria-pressed={isPreviewing}
                        onClick={() => playInstAudio(item, 'preview')}
                      >
                        {isPreviewing ? <Pause size={13} fill="currentColor" /> : <Play size={13} fill="currentColor" />}
                        <span>{isPreviewing ? 'Stop' : 'Preview'}</span>
                      </button>}
                      <button
                        type="button"
                        className="karaoke-inst-btn karaoke-inst-use"
                        disabled={shared && !canControl}
                        aria-label={isStageActive ? `Stop backing track ${item.title}` : `Play ${item.title} on stage`}
                        onClick={async () => {
                          if (!shared) return playInstAudio(item, 'stage');
                          setBackingError('');
                          if (await onBacking(item)) setInstOpen(false);
                          else setBackingError('Could not play this version for the room.');
                        }}
                      >
                        <span>{isStageActive ? 'On stage' : 'Play'}</span>
                      </button>
                    </div>
                    {(isPreviewing || isStageActive) && (
                      <span className="karaoke-inst-progress" aria-hidden="true">
                        <i style={{ width: `${instProgress}%` }} />
                      </span>
                    )}
                  </article>
                );
              })
            )}
          </div>

          <a
            className="karaoke-inst-yt-link"
            href={`https://www.youtube.com/results?search_query=${instrumentalQuery}`}
            target="_blank"
            rel="noreferrer"
          >
            <Youtube size={15} aria-hidden="true" />
            <span>Find full-length tracks on YouTube</span>
            <ExternalLink size={13} aria-hidden="true" />
          </a>
        </div>
      )}

      {/* Shareable Lyric Poster Modal */}
      {posterOpen && (
        <div className="karaoke-poster-modal" role="dialog" aria-label="Share lyric poster">
          <div className="karaoke-paste-head">
            <strong>Lyric poster card</strong>
            <button type="button" aria-label="Close lyric poster" onClick={() => setPosterOpen(false)}><X size={16} /></button>
          </div>
          <div className="karaoke-poster-preview">
            {posterBusy ? (
              <div className="karaoke-spinner" aria-label="Generating poster" />
            ) : posterUrl ? (
              <img src={posterUrl} alt={`Lyric poster for ${title}`} />
            ) : (
              <p>Could not render poster image on this browser.</p>
            )}
          </div>
          {shareHint && <small role="status">{shareHint}</small>}
          <div className="karaoke-paste-actions">
            <button type="button" onClick={() => setPosterOpen(false)}>Close</button>
            {posterUrl && <button type="button" className="karaoke-download-btn" onClick={async () => {
              setShareHint('');
              try {
                if (!await sharePoster(posterUrl,title)) setShareHint('Save PNG, then share the image from your device.');
              } catch (error) {
                if (error.name !== 'AbortError') setShareHint('Sharing failed. Save PNG to share manually.');
              }
            }}><Share2 size={14}/> Share</button>}
            {posterUrl && (
              <a className="karaoke-download-btn" href={posterUrl} download={`${(title || 'duet-lyrics').toLowerCase().replace(/[^a-z0-9]+/g, '-')}-poster.png`}>
                <Download size={14} aria-hidden="true" /> Save PNG
              </a>
            )}
          </div>
        </div>
      )}

      {/* Encore / Applause Session Card */}
      {encoreOpen && (
        <div className="karaoke-encore-card" role="dialog" aria-label="Encore summary">
          <button type="button" className="karaoke-encore-close" aria-label="Close encore card" onClick={() => setEncoreOpen(false)}><X size={16} /></button>
          <span className="karaoke-encore-icon" aria-hidden="true"><Trophy size={26} /></span>
          <h3>Bravo, {currentSinger.name}!</h3>
          <p>{title} · {artist}</p>
          <div className="karaoke-encore-stats">
            <div><strong>{cheerCount}</strong><small>Cheers</small></div>
            <div><strong>{Math.round(peakMic * 100)}%</strong><small>Peak mic</small></div>
            <div><strong>{singingStreak}</strong><small>Streak</small></div>
            <div><strong>{Math.max(1, currentIdx + 1)}</strong><small>Lines</small></div>
          </div>
          <div className="karaoke-encore-actions">
            <button type="button" onClick={() => { setEncoreOpen(false); onSeek?.(0); }}>
              <RotateCcw size={14} aria-hidden="true" /> Sing again
            </button>
            <button type="button" data-primary="true" onClick={() => { setEncoreOpen(false); void openSharePoster(); }}>
              <Share2 size={14} aria-hidden="true" /> Share poster
            </button>
          </div>
        </div>
      )}

      {/* Optional Paste LRC Drawer with Tap-to-Sync Builder */}
      {pasteOpen && (
        <div className="karaoke-paste-drawer" role="region" aria-label="Paste custom LRC lyrics">
          <div className="karaoke-paste-head">
            <strong>Paste synced LRC lyrics</strong>
            <button type="button" aria-label="Close LRC editor" onClick={() => setPasteOpen(false)}><X size={16} /></button>
          </div>
          <textarea
            rows={5}
            placeholder={'[00:00.00] First line\n[00:04.50] Second line\n\nOr paste plain lyrics and use Tap-to-Sync!'}
            value={customLrc}
            onChange={(e) => setCustomLrc(e.target.value)}
            aria-label="LRC lyrics text"
          />
          {tapSyncActive && plainSyncLines.length > 0 && (
            <div className="karaoke-tapsync-bar" role="region" aria-label="Tap-to-sync controls">
              <div className="karaoke-tapsync-preview">
                <small>Line {Math.min(tapSyncIdx + 1, plainSyncLines.length)} of {plainSyncLines.length}</small>
                <strong>{plainSyncLines[tapSyncIdx] || 'All lines synced!'}</strong>
              </div>
              <button
                type="button"
                className="karaoke-tapsync-stamp"
                disabled={tapSyncIdx >= plainSyncLines.length}
                onClick={stampTapSyncLine}
              >
                Stamp line
              </button>
            </div>
          )}
          <div className="karaoke-paste-actions">
            {plainSyncLines.length > 0 && (
              <button
                type="button"
                aria-pressed={tapSyncActive}
                onClick={() => {
                  setTapSyncActive((v) => !v);
                  setTapSyncIdx(0);
                }}
              >
                {tapSyncActive ? 'Stop sync' : 'Tap-to-Sync'}
              </button>
            )}
            {customLrc && (
              <button type="button" onClick={() => { setCustomLrc(''); setTapSyncActive(false); setTapSyncIdx(0); }}>Clear</button>
            )}
            <button type="button" data-primary="true" onClick={() => setPasteOpen(false)}>Done</button>
          </div>
        </div>
      )}

      {androidKaraoke && (
        <>
          {androidMenuOpen && (
            <button type="button" className="karaoke-android-sheet-backdrop" aria-label="Close karaoke controls" onClick={() => setAndroidMenuOpen(false)} />
          )}
          <div
            className="karaoke-android-sheet"
            data-open={androidMenuOpen || undefined}
            role="dialog"
            aria-label="Karaoke controls"
            aria-hidden={!androidMenuOpen || undefined}
            inert={!androidMenuOpen || undefined}
          >
            <div className="karaoke-android-sheet-head">
              <div>
                <strong>Karaoke controls</strong>
                <small>Sing, sound and room — one tab at a time.</small>
              </div>
              <button type="button" aria-label="Close karaoke controls" onClick={() => setAndroidMenuOpen(false)}>
                <X size={16} aria-hidden="true" />
              </button>
            </div>
            <div className="karaoke-sheet-tabs" role="tablist" aria-label="Karaoke control groups"
              onTouchStart={(event) => { swipeStartYRef.current = event.touches?.[0]?.clientX ?? null; }}
              onTouchEnd={(event) => {
                const startX = swipeStartYRef.current;
                const endX = event.changedTouches?.[0]?.clientX;
                swipeStartYRef.current = null;
                if (startX == null || endX == null || Math.abs(endX - startX) < 48) return;
                const order = ['sing', 'sound', 'room'];
                const next = order[Math.min(2, Math.max(0, order.indexOf(sheetTab) + (endX < startX ? 1 : -1)))];
                chooseSheetTab(next);
              }}>
              {[['sing', 'Sing'], ['sound', 'Sound'], ['room', 'Room']].map(([value, label]) => (
                <button key={value} type="button" role="tab" aria-selected={sheetTab === value}
                  data-active={sheetTab === value || undefined}
                  onClick={() => chooseSheetTab(value)}>{label}</button>
              ))}
            </div>
            <div className="karaoke-android-sheet-scroll" data-sheet-tab={sheetTab}>
              {sheetTab === 'sing' && (<>
                <div className="karaoke-android-sheet-chips">{topbarChips}</div>
                <div className="karaoke-sheet-key" role="group" aria-label="Lyric timing key">
                  <span>Key</span>
                  <button type="button" aria-label="Delay lyrics by 0.5 seconds" onClick={() => setOffsetMs((v) => Math.max(-10000, v - 500))}>−</button>
                  <strong>{offsetMs === 0 ? '0' : `${offsetMs > 0 ? '+' : ''}${(offsetMs / 1000).toFixed(1)}s`}</strong>
                  <button type="button" aria-label="Advance lyrics by 0.5 seconds" onClick={() => setOffsetMs((v) => Math.min(10000, v + 500))}>+</button>
                </div>
                <button
                  type="button"
                  className="karaoke-android-sheet-item"
                  aria-pressed={duetMode}
                  onClick={() => setDuetMode((v) => !v)}
                >
                  <span>{duetMode ? 'Duet split' : 'Solo mode'}</span><span>{duetMode ? 'On' : 'Off'}</span>
                </button>
                <button
                  type="button"
                  className="karaoke-android-sheet-item"
                  aria-pressed={pasteOpen}
                  onClick={() => { setAndroidMenuOpen(false); setPasteOpen((v) => !v); setStageOpen(false); }}
                >
                  <span>Paste LRC lyrics</span>
                </button>
              </>)}
              {/* Sound stays mounted (voice/screen portal target must not
                  unmount on tab switch); hidden unless active. */}
              <div hidden={sheetTab !== 'sound'}>
                {roomControls}
                {micCluster}
                {!shared && <p className="karaoke-sheet-note">Speaker &amp; Mic, headphones and echo live here. Mic and screen share stay in the room top bar.</p>}
              </div>
              {sheetTab === 'room' && (<>
                {onShareInvite && (
                  <button type="button" className="karaoke-android-sheet-item"
                    onClick={() => { setAndroidMenuOpen(false); onShareInvite(); }}>
                    <span>Share invite</span>
                  </button>
                )}
                <div className="karaoke-sheet-people">
                  {!host && <p className="karaoke-sheet-note">Following the host — song choices stay with them.</p>}
                  <h3>Waiting to join</h3>
                  {pendingJoins.length
                    ? <ul>{pendingJoins.map((request) => <li key={request.id}>{request.name}</li>)}</ul>
                    : <p>No one is waiting.</p>}
                  <h3>People</h3>
                  <ul>{baseSingers.map((singer) => (
                    <li key={singer.id}><span aria-hidden="true" style={{ background: singer.color }} />{singer.name}</li>
                  ))}</ul>
                </div>
                {shared && host && (
                  <div className="stage-bar-group stage-bar-song karaoke-sheet-song">
                    <button type="button" className="stage-step-btn" disabled={!canControl || queue.length < 2} onClick={() => onStep(-1)} aria-label="Previous song">&lsaquo;</button>
                    <select aria-label="Choose karaoke song" disabled={!canControl || !queue.length}
                      value={selectedId ?? ''} onChange={e => onChoose(e.target.value)}>
                      {!selectedId && <option value="">Add songs in the room</option>}
                      {queue.map(q => <option key={q.queueItemId} value={q.queueItemId}>{q.track.title} / {q.track.artist}</option>)}
                    </select>
                    <button type="button" className="stage-step-btn" disabled={!canControl || queue.length < 2} onClick={() => onStep(1)} aria-label="Next song">&rsaquo;</button>
                  </div>
                )}
              </>)}
            </div>
            <div className="karaoke-sheet-pinned">
              {onBrowse && <button type="button" className="karaoke-sheet-add" onClick={() => { setAndroidMenuOpen(false); onBrowse(); }} disabled={shared && !canControl}>+ Add song</button>}
              {shared && host
                ? <button type="button" className="karaoke-sheet-end" disabled={!canControl}
                    onClick={() => { if (confirmEnd) { setConfirmEnd(false); onEnd(); } else setConfirmEnd(true); }}>
                    {confirmEnd ? 'Tap again to end for all' : 'End karaoke'}</button>
                : <button type="button" className="karaoke-sheet-end" onClick={() => { setAndroidMenuOpen(false); onClose?.(); }}>End karaoke</button>}
            </div>
          </div>
        </>
      )}

      {/* Floating Bottom Footer: Chorus Reactions + Control Dock */}
      <footer className="karaoke-footer-stack">
        <div className="karaoke-reactions-strip" role="group" aria-label="Chorus reactions">
          {STAGE_REACTIONS.map(({ label, emoji }) => (
            <button
              key={label}
              type="button"
              className="karaoke-react-btn"
              aria-label={`Send ${label} reaction`}
              onClick={() => triggerBurst(emoji)}
            >
              <span aria-hidden="true">{emoji}</span>
            </button>
          ))}
        </div>

        <div className="karaoke-dock">
          {usingInstControls && (
            <div className="karaoke-active-inst-bar">
              <span><strong>Instrumental:</strong> {activeInst?.title || instList.find((i) => i.id === previewInstId)?.title || 'Backing track'}</span>
              <div className="karaoke-inst-tune" role="group" aria-label="Instrumental tempo and key">
                <button
                  type="button"
                  aria-label="Slow down instrumental"
                  disabled={instRate <= 0.75}
                  onClick={() => setInstRate((r) => Math.max(0.75, Number((r - 0.1).toFixed(2))))}
                >
                  −
                </button>
                <button
                  type="button"
                  aria-label="Reset instrumental speed"
                  onClick={() => setInstRate(1)}
                >
                  {instRate.toFixed(2)}×
                </button>
                <button
                  type="button"
                  aria-label="Speed up instrumental"
                  disabled={instRate >= 1.25}
                  onClick={() => setInstRate((r) => Math.min(1.25, Number((r + 0.1).toFixed(2))))}
                >
                  +
                </button>
                <button
                  type="button"
                  aria-pressed={!instPreservePitch}
                  aria-label={instPreservePitch ? 'Lock key enabled. Click to shift pitch with speed.' : 'Pitch shift enabled. Click to lock key.'}
                  onClick={() => setInstPreservePitch((v) => !v)}
                >
                  {instPreservePitch ? 'Key lock' : 'Key shift'}
                </button>
              </div>
              <button type="button" onClick={exitStageInstrumental}>Back to song</button>
            </div>
          )}
          <div className="karaoke-progress-row">
            <span className="karaoke-time">{formatTime(controlPosSec)}</span>
            <input
              type="range"
              className="karaoke-scrubber"
              min="0"
              max={controlDurSec}
              step="1"
              value={Math.min(Math.max(0, controlPosSec), controlDurSec)}
              disabled={!canSeekDock}
              aria-label={usingInstControls ? 'Seek instrumental position' : 'Seek song position'}
              style={{ '--seek-pct': `${progressPct}%` }}
              onChange={(e) => {
                const next = Number(e.target.value);
                if (usingInstControls) seekInstAudio(next);
                else onSeek?.(next);
              }}
            />
            <span className="karaoke-time">{formatTime(controlDurSec)}</span>
          </div>

          <div className="karaoke-controls-row">
            {/* Offset timing control */}
            <div className="karaoke-group" role="group" aria-label="Lyric timing offset">
              <button type="button" className="karaoke-ctrl" aria-label="Delay lyrics by 0.5 seconds" onClick={() => setOffsetMs((v) => Math.max(-10000, v - 500))}>
                <Minus size={15} aria-hidden="true" />
              </button>
              <button
                type="button"
                className="karaoke-offset-readout"
                aria-label="Reset lyric timing offset"
                onClick={() => setOffsetMs(0)}
                disabled={offsetMs === 0}
              >
                {offsetMs === 0 ? '0.0s' : `${offsetMs > 0 ? '+' : ''}${(offsetMs / 1000).toFixed(1)}s`}
                {offsetMs !== 0 && <RotateCcw size={11} aria-hidden="true" />}
              </button>
              <button type="button" className="karaoke-ctrl" aria-label="Advance lyrics by 0.5 seconds" onClick={() => setOffsetMs((v) => Math.min(10000, v + 500))}>
                <Plus size={15} aria-hidden="true" />
              </button>
            </div>

            {/* Center play/pause with live mic-energy pulse halo */}
            <button
              type="button"
              className="karaoke-play-btn"
              aria-label={controlPlaying ? 'Pause playback' : 'Play playback'}
              disabled={!canControlDock}
              onClick={() => {
                if (usingInstControls) toggleInstPlayback();
                else {
                  pausedRoomForInstRef.current = false;
                  onTogglePlay?.();
                }
              }}
            >
              {controlPlaying ? <Pause size={22} fill="currentColor" /> : <Play size={22} fill="currentColor" />}
            </button>

            {/* Right tools: Duet Split, Font size, Paste LRC */}
            <div className="karaoke-group">
              {!androidKaraoke && <button
                type="button"
                className="karaoke-ctrl-pill"
                aria-label={duetMode ? 'Switch to Solo mode' : 'Switch to Duet split mode'}
                aria-pressed={duetMode}
                onClick={() => setDuetMode((v) => !v)}
              >
                {duetMode ? <Users size={15} aria-hidden="true" /> : <AlignCenter size={15} aria-hidden="true" />}
                <span>{duetMode ? 'Duet' : 'Solo'}</span>
              </button>}
              <button
                type="button"
                className="karaoke-ctrl karaoke-font-btn"
                aria-label={`Lyric size ${Math.round(fontScale * 100)} percent. Tap to cycle.`}
                onClick={() => setFontScale((v) => (v >= 1.28 ? 0.88 : Number((v + 0.14).toFixed(2))))}
              >
                <span>Aa</span>
              </button>
              {!androidKaraoke && <button
                type="button"
                className="karaoke-ctrl"
                aria-label="Paste custom LRC lyrics"
                aria-pressed={pasteOpen}
                onClick={() => { setPasteOpen((v) => !v); setStageOpen(false); }}
              >
                <ClipboardPaste size={15} aria-hidden="true" />
              </button>}
            </div>
          </div>
        </div>
      </footer>
    </div>
  );
}
