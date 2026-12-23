// @vitest-environment jsdom
import React, {act} from 'react';
import {createRoot} from 'react-dom/client';
import {afterEach, beforeEach, expect, test, vi} from 'vitest';
import {useStudioNavigation} from './studioNavigation';
vi.mock('./studioPages',()=>({
  CommunityPage:{preload:async()=>{}},CommunityInbox:{preload:async()=>{}},CommunityProfile:{preload:async()=>{}},
}));

function Fixture() {
  const move=useStudioNavigation(true,'ABCDEF');
  return <div className="studio-application">
    <button id="browse" onClick={()=>move('/studio',true)}>Browse</button>
    <a href="/messages?to=friend">Inbox</a>
    <a href="/sign-in">Sign in</a>
    <button id="restore" onClick={()=>move(null,false)}>Return to room</button>
    <output>{location.pathname}</output>
  </div>;
}
let host,root;
const click=selector=>act(async()=>host.querySelector(selector).click());
beforeEach(async()=>{
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('open',vi.fn());
  history.replaceState(null,'','/room/ABCDEF');
  host=document.createElement('div');
  document.body.appendChild(host);
  root=createRoot(host);
  await act(async()=>root.render(<Fixture/>));
});
afterEach(async()=>{
  await act(async()=>root.unmount());
  host.remove();
  history.replaceState(null,'','/');
  vi.unstubAllGlobals();
});
test('browsing keeps the same room and preserves thread parameters',async()=>{
  await click('#browse');
  await click('a');
  expect(location.pathname+location.search).toBe('/messages?to=friend');
  expect(history.state).toEqual({duetDock:'ABCDEF'});
  await click('#restore');
  expect(location.pathname).toBe('/room/ABCDEF');
  expect(history.state).toBeNull();
});
test('login opens separately and does not replace the room',async()=>{
  await click('#browse');
  await click('a[href="/sign-in"]');
  expect(window.open).toHaveBeenCalledWith(location.origin+'/sign-in','_blank','noopener,noreferrer');
  expect(location.pathname).toBe('/studio');
});
