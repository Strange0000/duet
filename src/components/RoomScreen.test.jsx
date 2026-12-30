// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {beforeEach,afterEach,test,vi,expect} from 'vitest';
import RoomScreen from './RoomScreen';

let host, root, room, track, events, local;
const click = async (sound=false) => {
  await act(async()=>host.querySelector('.screen-start').click());
  if (sound) await act(async()=>document.querySelector('.screen-options input').click());
  await act(async()=>document.querySelector('.screen-choose').click());
};
beforeEach(async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getDisplayMedia:vi.fn()}});
  track={kind:'video',mediaStreamTrack:new EventTarget(),stop:vi.fn(),attach:vi.fn(),detach:vi.fn()};
  track.mediaStreamTrack.getSettings=()=>({displaySurface:'browser'});
  events={};
  local={createScreenTracks:vi.fn(async()=>[track]), publishTrack:vi.fn(async()=>{}),unpublishTrack:vi.fn(async()=>{})};
  room={localParticipant:local,remoteParticipants:new Map(),on:(k,v)=>events[k]=v,off:k=>delete events[k]};
  host=document.createElement('div');
  root=createRoot(host);
  await act(async()=>root.render(<RoomScreen room={room}/>));
});
afterEach(async()=>{
  await act(async()=>root.unmount());
  delete navigator.mediaDevices;
  vi.unstubAllGlobals();
});
test('explicit video only, browser stop releases capture',async()=>{
  expect(local.createScreenTracks).not.toHaveBeenCalled();
  await click();
  expect(local.createScreenTracks).toHaveBeenCalledWith(expect.objectContaining({audio:false}));
  expect(local.publishTrack).toHaveBeenCalledWith(track,expect.objectContaining({source:'screen_share'}));
  await act(async()=>track.mediaStreamTrack.dispatchEvent(new Event('ended')));
  expect(track.stop).toHaveBeenCalled();
  expect(local.unpublishTrack).toHaveBeenCalledWith(track);
  expect(document.querySelector('.screen-stop')).toBeNull();
});
test('a late picker result cannot publish after reconnect',async()=>{
  let complete;
  local.createScreenTracks.mockImplementation(()=>new Promise(resolve=>{complete=resolve;}));
  await click();
  await act(async()=>{events.reconnecting();events.reconnected();complete([track]);});
  expect(local.publishTrack).not.toHaveBeenCalled();
  expect(track.stop).toHaveBeenCalled();
});
test('rejection never leaves display capture active',async()=>{
  local.publishTrack.mockRejectedValue(new Error());
  await click();
  expect(track.stop).toHaveBeenCalled();
  expect(document.querySelector('[role=alert]')).toBeTruthy();
});
test('view, minimize, restore and remove remote screen',async()=>{
  room.remoteParticipants.set('p',{identity:'p',name:'Guest',getTrackPublication:s=>s==='screen_share'?{track}:null});
  await act(async()=>events.trackSubscribed());
  expect(track.attach).toHaveBeenCalledOnce();
  await act(async()=>document.querySelector('[aria-label="Minimize screen"]').click());
  expect(track.detach).toHaveBeenCalledOnce();
  await act(async()=>document.querySelector('[aria-label="Show screen"]').click());
  expect(track.attach).toHaveBeenCalledTimes(2);
  room.remoteParticipants.clear();
  await act(async()=>events.trackUnsubscribed());
  expect(document.querySelector('.screen-view')).toBeNull();
});

function announce(id='alice',video=track) {
  const pub={track:video,setEnabled:vi.fn(),trackSid:'screen-'+id};
  const person={identity:id,name:id,getTrackPublication:source=>source==='screen_share'?pub:null};
  room.remoteParticipants.set(id,person);
  events.trackSubscribed(video,pub,person);
  return pub;
}
test('unsubscription precedes LiveKit clearing the old track reference',async()=>{
  let pub;
  await act(async()=>{pub=announce();});
  await act(async()=>{
    events.trackUnsubscribed(track,pub);
    pub.track=undefined;
  });
  expect(document.querySelector('.screen-view')).toBeNull();
});
test('server revocation clears the sharing indicator and stops capture',async()=>{
  await click();
  await act(async()=>events.localTrackUnpublished({track}));
  expect(track.stop).toHaveBeenCalled();
  expect(document.querySelector('.screen-stop')).toBeNull();
  expect(local.unpublishTrack).not.toHaveBeenCalled();
});
test('reconnection blocks new capture and ignores out-of-order video events',async()=>{
  await act(async()=>{events.reconnecting();announce();});
  expect(host.querySelector('.screen-start')?.disabled).toBe(true);
  expect(document.querySelector('.screen-view')).toBeNull();
  await act(async()=>events.reconnected());
  expect(host.querySelector('.screen-start').disabled).toBe(false);
  expect(document.querySelector('.screen-view')).toBeTruthy();
});
test('disable only unselected and minimized videos, and resume when restored',async()=>{
  let a,b;
  const video={attach:vi.fn(),detach:vi.fn()};
  await act(async()=>{a=announce();b=announce('bob',video);});
  expect(b.setEnabled).toHaveBeenLastCalledWith(false);
  const picker=document.querySelector('.screen-view select');
  await act(async()=>{picker.value='bob';picker.dispatchEvent(new Event('change',{bubbles:true}));});
  expect(a.setEnabled).toHaveBeenLastCalledWith(false);
  expect(b.setEnabled).toHaveBeenLastCalledWith(true);
  await act(async()=>document.querySelector('[aria-label="Minimize screen"]').click());
  expect(b.setEnabled).toHaveBeenLastCalledWith(false);
  await act(async()=>document.querySelector('[aria-label="Show screen"]').click());
  expect(b.setEnabled).toHaveBeenLastCalledWith(true);
});
test('pagehide during publication stops capture and never restores the live badge',async()=>{
  let finish;
  local.publishTrack.mockImplementation(()=>new Promise(resolve=>{finish=resolve;}));
  await click();
  await act(async()=>{window.dispatchEvent(new Event('pagehide'));finish({track});});
  expect(track.stop).toHaveBeenCalledTimes(1);
  expect(local.unpublishTrack).toHaveBeenCalledTimes(1);
  expect(document.querySelector('.screen-stop')).toBeNull();
});

test('picture in picture keeps the same video attached and exits on removal',async()=>{
  const videoProto=HTMLVideoElement.prototype;
  const request=vi.fn(async function(){
    document.pictureInPictureElement=this;
    this.dispatchEvent(new Event('enterpictureinpicture'));
  });
  Object.defineProperty(videoProto,'requestPictureInPicture',{configurable:true,value:request});
  Object.defineProperty(document,'pictureInPictureEnabled',{configurable:true,value:true});
  const leave=vi.fn(async()=>{document.pictureInPictureElement=null;});
  document.exitPictureInPicture=leave;
  try {
    await act(async()=>{announce();});
    await act(async()=>document.querySelector('[aria-label="Pop out screen"]').click());
    expect(request).toHaveBeenCalledOnce();
    expect(track.detach).not.toHaveBeenCalled();
    expect(document.querySelector('.screen-return')).toBeTruthy();
    room.remoteParticipants.clear();
    await act(async()=>events.trackUnpublished());
    expect(leave).toHaveBeenCalledOnce();
    expect(track.detach).toHaveBeenCalledOnce();
  } finally {
    delete videoProto.requestPictureInPicture;
    delete document.pictureInPictureEnabled;
    delete document.pictureInPictureElement;
    delete document.exitPictureInPicture;
  }
});

function soundTrack() {
  return {kind:'audio',mediaStreamTrack:new EventTarget(),stop:vi.fn(),attach:vi.fn(),detach:vi.fn(),setVolume:vi.fn()};
}

test('default strips unexpected audio and cancel never opens capture',async()=>{
  await act(async()=>host.querySelector('.screen-start').click());
  await act(async()=>document.querySelector('.screen-options footer button').click());
  expect(local.createScreenTracks).not.toHaveBeenCalled();
  const audio=soundTrack();
  local.createScreenTracks.mockResolvedValue([track,audio]);
  await click();
  expect(audio.stop).toHaveBeenCalledOnce();
  expect(local.publishTrack).toHaveBeenCalledOnce();
});
test('sound is opt-in per capture and stops with video',async()=>{
  const audio=soundTrack();
  local.createScreenTracks.mockResolvedValue([track,audio]);
  await click(true);
  expect(local.createScreenTracks).toHaveBeenCalledWith(expect.objectContaining({audio:true,systemAudio:'exclude'}));
  expect(local.publishTrack).toHaveBeenCalledWith(audio,{source:'screen_share_audio'});
  await act(async()=>track.mediaStreamTrack.dispatchEvent(new Event('ended')));
  expect(audio.stop).toHaveBeenCalledOnce();
  expect(local.unpublishTrack).toHaveBeenCalledWith(audio);
  await act(async()=>host.querySelector('.screen-start').click());
  expect(document.querySelector('.screen-options input').checked).toBe(false);
});
test('failed audio publish releases audio but retains video with notice',async()=>{
  const audio=soundTrack();
  local.createScreenTracks.mockResolvedValue([track,audio]);
  local.publishTrack.mockResolvedValueOnce({}).mockRejectedValueOnce(new Error());
  await click(true);
  expect(audio.stop).toHaveBeenCalledOnce();
  expect(track.stop).not.toHaveBeenCalled();
  expect(document.querySelector('.screen-alert').textContent).toContain('video only');
});
test('inline viewer receives only matching sound and clears on disconnect',async()=>{
  const slot=document.createElement('div');
  const audio=soundTrack();
  const play=vi.spyOn(HTMLMediaElement.prototype,'play').mockResolvedValue();
  try {
    await act(async()=>root.render(<RoomScreen room={room} screenNode={slot}/>));
    room.remoteParticipants.set('p',{identity:'p',getTrackPublication:s=>({track:s==='screen_share'?track:audio})});
    await act(async()=>events.trackSubscribed());
    expect(slot.querySelector('video')).toBeTruthy();
    expect(audio.attach).toHaveBeenCalledOnce();
    await act(async()=>slot.querySelector('[aria-label="Mute screen sound"]').click());
    expect(audio.detach).toHaveBeenCalledOnce();
    await act(async()=>events.reconnecting());
    expect(audio.detach).toHaveBeenCalledOnce();
    expect(slot.childElementCount).toBe(0);
  } finally { play.mockRestore(); }
});

test('a browser returning system audio cannot publish it as tab sound',async()=>{
  const audio=soundTrack();
  track.mediaStreamTrack.getSettings=()=>({displaySurface:'monitor'});
  local.createScreenTracks.mockResolvedValue([track,audio]);
  await click(true);
  expect(audio.stop).toHaveBeenCalledOnce();
  expect(local.publishTrack).toHaveBeenCalledOnce();
  expect(document.querySelector('.screen-stop').textContent).toContain('Video only');
});
test('reconnect during audio publication releases both tracks once',async()=>{
  let complete;
  const audio=soundTrack();
  local.createScreenTracks.mockResolvedValue([track,audio]);
  local.publishTrack.mockResolvedValueOnce({}).mockImplementationOnce(()=>new Promise(r=>{complete=r;}));
  await click(true);
  await act(async()=>{events.reconnecting();events.reconnected();complete({});});
  expect(track.stop).toHaveBeenCalledOnce();
  expect(audio.stop).toHaveBeenCalledOnce();
  expect(local.unpublishTrack).toHaveBeenCalledTimes(2);
  expect(document.querySelector('.screen-stop')).toBeNull();
});

test('source guide cards reset audio on switch, keep window video-only, and allow opt-in system audio for Entire screen',async()=>{
  await act(async()=>host.querySelector('.screen-start').click());
  const cards = Array.from(document.querySelectorAll('.screen-source-card'));
  expect(cards).toHaveLength(3);
  const checkbox = document.querySelector('.screen-options input');
  await act(async()=>checkbox.click());
  expect(checkbox.checked).toBe(true);
  expect(cards[0].getAttribute('aria-checked')).toBe('true');

  // Selecting App window resets audio opt-in to false.
  await act(async()=>cards[1].click());
  expect(cards[1].getAttribute('aria-checked')).toBe('true');
  expect(checkbox.checked).toBe(false);

  // Turning audio on from App window switches back to Browser tab.
  await act(async()=>checkbox.click());
  expect(cards[0].getAttribute('aria-checked')).toBe('true');
  expect(checkbox.checked).toBe(true);

  // Selecting Entire screen resets audio so system audio is always deliberate.
  await act(async()=>cards[2].click());
  expect(cards[2].getAttribute('aria-checked')).toBe('true');
  expect(checkbox.checked).toBe(false);

  // Explicitly enabling audio on Entire screen keeps Entire screen selected with system audio warning.
  await act(async()=>checkbox.click());
  expect(cards[2].getAttribute('aria-checked')).toBe('true');
  expect(checkbox.checked).toBe(true);
  expect(document.querySelector('.screen-options-summary').getAttribute('data-warning')).toBe('true');

  // Verify monitor audio publishes when explicitly opted in for Entire screen.
  const audio = soundTrack();
  track.mediaStreamTrack.getSettings = () => ({ displaySurface: 'monitor' });
  local.createScreenTracks.mockResolvedValue([track, audio]);
  await act(async()=>document.querySelector('.screen-choose').click());
  expect(local.createScreenTracks).toHaveBeenCalledWith(expect.objectContaining({ audio: true, systemAudio: 'include' }));
  expect(local.publishTrack).toHaveBeenCalledWith(audio, { source: 'screen_share_audio' });
  expect(document.querySelector('.screen-stop').textContent).toContain('Sharing with sound');
});

test('window audio is never published even when system audio opt-in is enabled',async()=>{
  const audio = soundTrack();
  track.mediaStreamTrack.getSettings = () => ({ displaySurface: 'window' });
  local.createScreenTracks.mockResolvedValue([track, audio]);
  await act(async()=>host.querySelector('.screen-start').click());
  const cards = Array.from(document.querySelectorAll('.screen-source-card'));
  await act(async()=>cards[2].click());
  await act(async()=>document.querySelector('.screen-options input').click());
  await act(async()=>document.querySelector('.screen-choose').click());
  expect(audio.stop).toHaveBeenCalledOnce();
  expect(local.publishTrack).toHaveBeenCalledOnce();
  expect(document.querySelector('.screen-stop').textContent).toContain('Video only');
});

test('without getDisplayMedia (Android WebView) the option stays visible and explains',async()=>{
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{}});
  await act(async()=>root.render(<RoomScreen room={room}/>));
  const btn=host.querySelector('.screen-start');
  expect(btn).toBeTruthy();
  await act(async()=>btn.click());
  expect(document.querySelector('[role=alert]')?.textContent).toContain('not available in the Android app yet');
  expect(local.createScreenTracks).not.toHaveBeenCalled();
});
