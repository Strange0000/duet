// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {test, expect, vi} from 'vitest';
import RoomVoice from '../components/RoomVoice';

const fake = vi.hoisted(()=>({events:{}, publish:vi.fn(),start:vi.fn()}));
vi.mock('../components/VoiceAudio',()=>({default:()=>null}));
vi.mock('livekit-client',()=>({
  RoomEvent:{ActiveSpeakersChanged:'speakers',Disconnected:'disconnect',AudioPlaybackStatusChanged:'audio'},
  Room:class {
    on(name,cb){ fake.events[name]=cb; }
    localParticipant={isMicrophoneEnabled:false,async setMicrophoneEnabled(value){
      fake.publish(value); this.isMicrophoneEnabled=value;
    }};
    canPlaybackAudio=false;
    async startAudio(){this.canPlaybackAudio=true;fake.start();}
    async connect(){}
    async disconnect(){}
  },
}));
test('Karaoke keeps backing volume, enables guest audio and requires an explicit tap to sing',async()=>{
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
    expect(fake.publish).toHaveBeenLastCalledWith(false);
    expect(duck).toHaveBeenLastCalledWith(true);
    expect(fetch).toHaveBeenCalledTimes(1);
  } finally {await act(async()=>root.unmount());vi.unstubAllGlobals();}
});
