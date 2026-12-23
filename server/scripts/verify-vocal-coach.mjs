import test from 'node:test';
import assert from 'node:assert/strict';
import { requestTip, registerVocalCoach } from '../src/services/vocalCoach.js';
import express from 'express';
import { once } from 'node:events';
const stats = {low:55,high:66,stability:82};
const env = {GEMINI_API_KEY:'fake-key',DUET_COACH_MODEL:'gemini-test'};

test('reject disabled coach, unexpected fields and invalid ranges without contacting Google',async () => {
  let calls = 0;
  const send = () => calls++;
  await assert.rejects(requestTip(stats,{},send));
  for (const extra of [{audio:'x'},{userId:'x'},{high:54},{low:-1},{stability:101},{high:'69'}])
    await assert.rejects(requestTip({...stats,...extra},env,send));
  assert.equal(calls,0);
});
test('server sends only a fixed prompt with numeric summary and handles quota errors',async () => {
  const result = await requestTip(stats,env,async (url,opts) => {
    assert.ok(!url.includes('fake-key'));
    assert.equal(opts.headers['x-goog-api-key'],'fake-key');
    assert.ok(!opts.body.includes('fake-key'));
    assert.match(opts.body,/55 to 66/);
    return Response.json({candidates:[{content:{parts:[{text:'Practice slowly.'}]}}]});
  });
  assert.equal(result,'Practice slowly.');
  await assert.rejects(requestTip(stats,env,async()=>new Response('',{status:429})));
});
test('route requires a profile and rejects extra client data', async t => {
  const app = express();
  app.use(express.json());
  registerVocalCoach({router:app,limit:(_r,_s,next)=>next(), handle:f=>f,
    signedIn:(req,res,next)=>{if(!req.headers.authorization) return res.sendStatus(401); req.viewer={userId:'local'};next();}});
  const server = app.listen(0,'127.0.0.1');
  t.after(()=>server.close());
  await once(server,'listening');
  const post = authorization => fetch('http://127.0.0.1:'+server.address().port+'/vocal-coach',
    {method:'POST',headers:{authorization,'Content-Type':'application/json'},body:JSON.stringify({...stats,audio:'no'})});
  assert.equal((await post('')).status,401);
  assert.equal((await post('fake')).status,400);
});
