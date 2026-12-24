/* @vitest-environment jsdom */
import React,{act} from 'react'
import {createRoot} from 'react-dom/client'
import {it,vi,expect,beforeEach,afterEach} from 'vitest'
import KaraokeStage from '../src/components/KaraokeStage.jsx'
import {fetchLiveTrendingSongs} from '../src/services/trendingApi.js'
import {trackSchema} from '../server/src/validators/events.js'
beforeEach(() => vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); document.body.replaceChildren() })
for(const fail of [false,true]) it(fail?'cleanup on audio error':'cleanup on late permission', async()=>{
 const root=createRoot(document.body.appendChild(document.createElement('div')))
 let resolve
 const stop=vi.fn()
 const p=new Promise(r=>resolve=r)
 const request=vi.fn(()=>p)
 vi.stubGlobal('navigator', {mediaDevices:{getUserMedia:request}})
 const node=()=>({connect(){},gain:{},frequencyBinCount:128,getByteFrequencyData(){}})
 vi.stubGlobal('AudioContext',class {
 constructor(){if(fail)throw Error('failed')}
 sampleRate=10
 createMediaStreamSource=node
 createConvolver=node
 createGain=node
 createAnalyser=node
 createBuffer(){return {getChannelData:()=>new Float32Array(16)}}
 async close(){}
 })
 try{
 await act(async()=>root.render(<KaraokeStage open />))
 await act(async()=>document.querySelector('[aria-label="Turn on live microphone pulse"]').click())
 expect(request).toHaveBeenCalledOnce()
 if(!fail)await act(async()=>root.render(<KaraokeStage open={false}/>))
 await act(async()=>resolve({getTracks:()=>[{stop}]}))
 expect(stop).toHaveBeenCalledOnce()
 }finally{await act(async()=>root.unmount());vi.unstubAllGlobals()}
})
it('omits gated songs and treats an unknown duration as null',async()=>{
 vi.stubGlobal('fetch',async()=>({ok:true,json:async()=>({data:[
   {id:'Ab123',title:'Restricted',is_streamable:false,is_stream_gated:true},
   {id:'Ab124',title:'Available',is_streamable:true}
 ]})}))
 const {items}=await fetchLiveTrendingSongs('global',new AbortController().signal)
 expect(items.map(item=>item.title)).toEqual(['Available'])
 expect(items[0].durationSec).toBeNull()
 expect(trackSchema.safeParse(items[0]).success).toBe(true)
})
it('track change should remove prior lyrics',async()=>{
 const root=createRoot(document.body.appendChild(document.createElement('div')))
 HTMLElement.prototype.scrollTo=vi.fn()
 const mock=vi.fn(async()=>({ok:false,status:404}))
 vi.stubGlobal('fetch',mock)
 const render=title=>act(async()=>root.render(<KaraokeStage open track={{title,artist:'Sample Artist',uploadId:'fixture'}}/>))
 try{
 await render('Song One')
 expect(mock).not.toHaveBeenCalled()
 await act(async()=>document.querySelector('button[aria-label="Paste custom LRC lyrics"]').click())
 const area=document.querySelector('textarea')
 await act(async()=>{
 Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(area,'[00:00.00] Original lyric')
 area.dispatchEvent(new Event('input',{bubbles:true}))
 })
 await act(async()=>document.querySelector('button[aria-label="Close LRC editor"]').click())
 expect(document.body.textContent).toContain('Original lyric')
 await render('Song Two')
 expect(mock).not.toHaveBeenCalled()
 expect(document.body.textContent.includes('Original lyric')).toBe(false)
 }finally{await act(async()=>root.unmount());vi.unstubAllGlobals()}
})
it('exposes queue selection, passing and end controls to the host', async()=>{
 const root=createRoot(document.body.appendChild(document.createElement('div')))
 const choose=vi.fn(),pass=vi.fn(),end=vi.fn()
 const queue=['first','second'].map(id=>({queueItemId:id, track:{id,title:id,artist:'Test',uploadId:id}}))
 try{
  await act(async()=>root.render(<KaraokeStage shared open host canControl selectedId="first"
    queue={queue} track={queue[0].track} onChoose={choose} onSinger={pass} onEnd={end}
    participants={[{id:'one',name:'Host'},{id:'two',name:'Guest'}]}/>))
  const select=document.querySelector('[aria-label="Choose karaoke song"]')
  select.value='second'
  await act(async()=>{
    select.dispatchEvent(new Event('change',{bubbles:true}))
    document.querySelector('[aria-label="Pass the mic to next singer"]').click()
    Array.from(document.querySelectorAll('button')).find(b=>b.textContent==='End for all').click()
  })
  expect(choose).toHaveBeenCalledWith('second')
  expect(pass).toHaveBeenCalledWith('two')
  expect(end).toHaveBeenCalledOnce()
 }finally{await act(async()=>root.unmount())}
})

it('supports Tap-to-Sync LRC stamping, participant-aware duet legend, and keyboard shortcuts', async () => {
 const root = createRoot(document.body.appendChild(document.createElement('div')))
 HTMLElement.prototype.scrollTo = vi.fn()
 const seek = vi.fn()
 try {
  await act(async () => root.render(
   <KaraokeStage
    open
    canControl
    onSeek={seek}
    track={{ id: 't1', title: 'Test Song', artist: 'Test Artist', uploadId: 'u1' }}
    playback={{ playbackState: 'playing', anchorPositionMs: 12340 }}
    getSyncedPositionMs={(pb) => pb.anchorPositionMs}
    participants={[{ id: 'a', name: 'Maya' }, { id: 'b', name: 'Leo' }]}
   />
  ))

  // Open Paste LRC drawer and test Tap-to-Sync
  await act(async () => document.querySelector('button[aria-label="Paste custom LRC lyrics"]').click())
  const area = document.querySelector('textarea')
  await act(async () => {
   Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, 'First plain line\nSecond plain line')
   area.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const tapBtn = Array.from(document.querySelectorAll('button')).find(b => b.textContent === 'Tap-to-Sync')
  expect(tapBtn).toBeTruthy()
  await act(async () => tapBtn.click())
  const stampBtn = document.querySelector('.karaoke-tapsync-stamp')
  expect(stampBtn).toBeTruthy()
  await act(async () => stampBtn.click())
  expect(area.value).toContain('[00:12.34] First plain line')
  await act(async () => document.querySelector('button[aria-label="Close LRC editor"]').click())

  // Toggle Duet mode via keyboard 'd' and verify participant-aware legend
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'd', bubbles: true })))
  const legend = document.querySelector('.karaoke-duet-legend')
  expect(legend).toBeTruthy()
  expect(legend.textContent).toContain('Maya')
  expect(legend.textContent).toContain('Leo')

  // Open keyboard shortcuts popover via '?'
  await act(async () => window.dispatchEvent(new KeyboardEvent('keydown', { key: '?', bubbles: true })))
  expect(document.querySelector('.karaoke-shortcuts-popover')).toBeTruthy()
 } finally {
  await act(async () => root.unmount())
 }
})

