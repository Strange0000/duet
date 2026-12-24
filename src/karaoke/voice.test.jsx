// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {test, expect, vi} from 'vitest';
import RoomVoice from '../components/RoomVoice';

const fake = vi.hoisted(()=>({events:{}, publish:vi.fn(), start:vi.fn(), restart:vi.fn(), switchOutput:vi.fn(async()=>true), pub:null}));
vi.mock('../components/VoiceAudio',()=>({default:()=>null}));
vi.mock('livekit-client',()=>({
  RoomEvent:{ActiveSpeakersChanged:'speakers',Disconnected:'disconnect',AudioPlaybackStatusChanged:'audio'},
  Room:class {
    constructor(options){ this.options = options; }
    on(name,cb){ fake.events[name]=cb; }
    switchActiveDevice = fake.switchOutput;
    localParticipant={
      isMicrophoneEnabled:false,
      getTrackPublication(){ return fake.pub; },
      async setMicrophoneEnabled(value, opts){
        fake.publish(value, opts);
        this.isMicrophoneEnabled=value;
        if (value && !fake.pub) {
          fake.pub = {
            source: 'microphone',
            isMuted: false,
            track: {
              restartTrack: fake.restart,
              mediaStreamTrack: {
                label: 'Built-in Array Microphone',
                getSettings: () => ({ deviceId: opts?.deviceId || 'builtin', sampleRate: 48000, channelCount: 1, echoCancellation: opts?.echoCancellation, noiseSuppression: opts?.noiseSuppression, autoGainControl: opts?.autoGainControl }),
              },
            },
          };
        }
      },
    };
    canPlaybackAudio=false;
    async startAudio(){this.canPlaybackAudio=true;fake.start();}
    async connect(){}
    async disconnect(){}
  },
}));
test('Karaoke keeps backing volume, enables guest audio and requires an explicit tap to sing',async()=>{
  fake.pub = null;
  fake.publish.mockClear();
  fake.start.mockClear();
  fake.restart.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({url:'local',token:'fixture'})));
  const host=document.createElement('div'), stage=document.createElement('div');
  const root=createRoot(host);
  const duck=vi.fn(), state=vi.fn();
  const render=async karaoke=>act(async()=>{
    root.render(<RoomVoice session={{sessionToken:'fixture',roomCode:'demo'}} participants={[]}
      onDucking={duck} onMicState={state} stageNode={karaoke?stage:null} karaoke={karaoke}/>);
  });
  try {
    await render(false);
    await vi.waitFor(()=>expect(fake.events.speakers).toBeTypeOf('function'));
    await act(async()=>fake.events.speakers([{identity:'a'}]));
    expect(duck).toHaveBeenLastCalledWith(true);
    await render(true);
    expect(duck).toHaveBeenLastCalledWith(false);
    expect(fake.publish).not.toHaveBeenCalled();
    await act(async()=>stage.querySelector('button').click());
    expect(fake.start).toHaveBeenCalled();
    expect(fake.publish).not.toHaveBeenCalled();
    await act(async()=>stage.querySelector('.stage-live-mic').click());
    expect(state).toHaveBeenLastCalledWith(true);
    await act(async()=>fake.events.speakers([{identity:'a'},{identity:'b'}]));
    expect(duck).toHaveBeenLastCalledWith(false);
    await render(false);
    expect(fake.publish).toHaveBeenLastCalledWith(false, undefined);
    expect(duck).toHaveBeenLastCalledWith(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {await act(async()=>root.unmount());vi.unstubAllGlobals();}
});

test('toggling Headphones mode restarts the live mic track and Bluetooth default auto-selects built-in mic',async()=>{
  fake.pub = null;
  fake.publish.mockClear();
  fake.restart.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('fetch',vi.fn(async()=>Response.json({url:'local',token:'fixture'})));
  const originalDevices = navigator.mediaDevices;
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      enumerateDevices: vi.fn(async () => [
        { kind: 'audioinput', deviceId: 'default', label: 'Headset (AirPods Hands-Free AG Audio)' },
        { kind: 'audioinput', deviceId: 'bt-1', label: 'Headset (AirPods Hands-Free AG Audio)' },
        { kind: 'audioinput', deviceId: 'builtin-1', label: 'Microphone Array (Realtek Internal)' },
      ]),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  });
  const host=document.createElement('div'), stage=document.createElement('div');
  const root=createRoot(host);
  try {
    await act(async()=>{
      root.render(<RoomVoice session={{sessionToken:'fixture',roomCode:'demo'}} participants={[]}
        onDucking={()=>{}} onMicState={()=>{}} stageNode={stage} karaoke/>);
    });
    await vi.waitFor(()=>expect(stage.querySelector('.stage-live-mic')).toBeTruthy());
    await act(async()=>stage.querySelector('.stage-live-mic').click());
    expect(fake.publish).toHaveBeenCalledWith(true, expect.objectContaining({
      deviceId: 'builtin-1',
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: false,
    }));

    // Toggling Headphones mode while unmuted must call restartTrack with echoCancellation: false.
    await act(async()=>stage.querySelector('.stage-vocal-mode').click());
    expect(fake.restart).toHaveBeenCalledWith(expect.objectContaining({
      deviceId: 'builtin-1',
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    }));
  } finally {
    await act(async()=>root.unmount());
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: originalDevices });
    vi.unstubAllGlobals();
  }
});

test('stage Speaker & Mic modal switches both microphone input and speaker output and syncs global prefs', async () => {
  const { getAudioPrefs, setPreferredMicId, setPreferredOutputId } = await import('../utils/audioDevices');
  setPreferredMicId('');
  setPreferredOutputId('');
  fake.pub = null;
  fake.publish.mockClear();
  fake.restart.mockClear();
  fake.switchOutput.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ url: 'local', token: 'fixture' })));
  const originalDevices = navigator.mediaDevices;
  const originalAudioCtx = window.AudioContext;
  window.AudioContext = class { setSinkId() {} };
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      enumerateDevices: vi.fn(async () => [
        { kind: 'audioinput', deviceId: 'usb-mic', label: 'Blue Yeti USB Microphone' },
        { kind: 'audioinput', deviceId: 'builtin-1', label: 'Built-in Array Microphone' },
        { kind: 'audiooutput', deviceId: 'speakers', label: 'Built-in Speakers' },
        { kind: 'audiooutput', deviceId: 'bt-out', label: 'Sony WH-1000XM5 (Bluetooth)' },
      ]),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  });
  const host = document.createElement('div');
  const stage = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<RoomVoice session={{ sessionToken: 'fixture', roomCode: 'demo' }} participants={[]}
        onDucking={() => {}} onMicState={() => {}} stageNode={stage} karaoke />);
    });
    await vi.waitFor(() => expect(stage.querySelector('.stage-audio-btn')).toBeTruthy());
    await act(async () => stage.querySelector('.stage-audio-btn').click());
    const popover = document.querySelector('.stage-audio-popover');
    expect(popover).toBeTruthy();

    await act(async () => stage.querySelector('.stage-live-mic').click());
    const micSelect = popover.querySelector('[aria-label="Microphone input device"]');
    const outSelect = popover.querySelector('[aria-label="Audio output device"]');
    expect(micSelect).toBeTruthy();
    expect(outSelect).toBeTruthy();

    micSelect.value = 'usb-mic';
    await act(async () => micSelect.dispatchEvent(new Event('change', { bubbles: true })));
    expect(fake.restart).toHaveBeenCalledWith(expect.objectContaining({
      deviceId: { exact: 'usb-mic' },
      sampleRate: { ideal: 48000 },
      channelCount: { ideal: 1 },
    }));
    expect(getAudioPrefs().micId).toBe('usb-mic');

    outSelect.value = 'bt-out';
    await act(async () => outSelect.dispatchEvent(new Event('change', { bubbles: true })));
    expect(fake.switchOutput).toHaveBeenCalledWith('audiooutput', 'bt-out');
    expect(getAudioPrefs().outputId).toBe('bt-out');
  } finally {
    await act(async () => root.unmount());
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: originalDevices });
    window.AudioContext = originalAudioCtx;
    setPreferredMicId('');
    setPreferredOutputId('');
    vi.unstubAllGlobals();
  }
});

test('auto-switches off Bluetooth HFP mic immediately after first permission reveals device labels', async () => {
  const { getAudioPrefs, setPreferredMicId, setPreferredOutputId } = await import('../utils/audioDevices');
  setPreferredMicId('');
  setPreferredOutputId('');
  let permissionGranted = false;
  fake.pub = null;
  fake.publish.mockClear();
  fake.restart.mockClear();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('fetch', vi.fn(async () => Response.json({ url: 'local', token: 'fixture' })));
  const originalDevices = navigator.mediaDevices;
  Object.defineProperty(navigator, 'mediaDevices', {
    configurable: true,
    value: {
      enumerateDevices: vi.fn(async () => permissionGranted
        ? [
            { kind: 'audioinput', deviceId: 'default', label: 'Headset (AirPods Hands-Free AG Audio)' },
            { kind: 'audioinput', deviceId: 'bt-1', label: 'Headset (AirPods Hands-Free AG Audio)' },
            { kind: 'audioinput', deviceId: 'builtin-1', label: 'Microphone Array (Realtek Internal)' },
          ]
        : [
            { kind: 'audioinput', deviceId: 'default', label: '' },
            { kind: 'audioinput', deviceId: 'bt-1', label: '' },
            { kind: 'audioinput', deviceId: 'builtin-1', label: '' },
          ]),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    },
  });
  fake.publish.mockImplementationOnce(() => {
    permissionGranted = true;
    fake.pub = {
      source: 'microphone',
      isMuted: false,
      track: {
        restartTrack: fake.restart,
        mediaStreamTrack: {
          label: 'Headset (AirPods Hands-Free AG Audio)',
          getSettings: () => ({ deviceId: 'bt-1', sampleRate: 16000, channelCount: 1, echoCancellation: true }),
        },
      },
    };
  });
  const host = document.createElement('div');
  const stage = document.createElement('div');
  const root = createRoot(host);
  try {
    await act(async () => {
      root.render(<RoomVoice session={{ sessionToken: 'fixture', roomCode: 'demo' }} participants={[]}
        onDucking={() => {}} onMicState={() => {}} stageNode={stage} karaoke />);
    });
    await vi.waitFor(() => expect(stage.querySelector('.stage-live-mic')).toBeTruthy());
    await act(async () => stage.querySelector('.stage-live-mic').click());
    expect(fake.restart).toHaveBeenCalledWith(expect.objectContaining({
      deviceId: { exact: 'builtin-1' },
      sampleRate: { ideal: 48000 },
      channelCount: { ideal: 1 },
    }));
    expect(getAudioPrefs().micId).toBe('builtin-1');
  } finally {
    await act(async () => root.unmount());
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: originalDevices });
    setPreferredMicId('');
    setPreferredOutputId('');
    vi.unstubAllGlobals();
  }
});
