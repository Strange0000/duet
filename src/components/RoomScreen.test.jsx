// @vitest-environment jsdom
import React,{act} from 'react';
import {createRoot} from 'react-dom/client';
import {beforeEach,afterEach,test,vi,expect} from 'vitest';
import RoomScreen from './RoomScreen';

let host, root, room, track, events, local;
const click = () => act(async()=>host.querySelector('.screen-start').click());
beforeEach(async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  Object.defineProperty(navigator,'mediaDevices',{configurable:true,value:{getDisplayMedia:vi.fn()}});
  track={kind:'video',mediaStreamTrack:new EventTarget(),stop:vi.fn(),attach:vi.fn(),detach:vi.fn()};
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
