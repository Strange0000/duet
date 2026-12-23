import { expect, test } from 'vitest';
import { note, pitch, summary, timedWords } from './pitch';
import { remember, recent, discard } from './history';

test('steady notes at common sample rates, silence and range', () => {
  for (const rate of [44100,48000]) for (const hz of [110,220,440,880]) {
    const signal = Float32Array.from({length:2048}, (_,i) => .3*Math.sin(2*Math.PI*i*hz/rate));
    expect(note(pitch(signal,rate))).toBe('A'+Math.round(4+Math.log2(hz/440)));
  }
  expect(pitch(new Float32Array(2048),48000)).toBeNull();
  expect(summary([null,69,null])).toBeNull();
  expect(summary([69,69,69,null,72,72,72])).toEqual({low:69,high:72,stability:100});
});
test('enhanced LRC respects offsets and plain lines keep their sweep', () => {
  expect(timedWords('plain')).toBeNull();
  expect(timedWords('<00:01.25>Hello <00:02.001>world',100).slice(1))
    .toEqual([{ms:1150,text:'Hello '},{ms:1901,text:'world'}]);
});
test('drafts are bounded and isolated by owner', () => {
  for (let id=0;id<4;id++) remember('alice',{id});
  expect(recent('alice').map(t=>t.id)).toEqual([3,2,1]);
  expect(recent('bob')).toEqual([]);
  expect(recent(null)).toEqual([]);
  discard('alice',3);
  expect(recent('alice').map(t=>t.id)).toEqual([2,1]);
});
