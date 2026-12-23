import sampleURL from './sample.worklet.js?url&no-inline';
import { pitch, summary } from './pitch';

export function capture({ file, impulse, mix, meter, status, finish, fail }) {
  let stream, recorder, backing, url, timer, sample, closed = false, deadline;
  const ctx = new AudioContext();
  const chunks = [], notes = [], excerpt = [];
  const voice = ctx.createGain(), music = ctx.createGain(), wet = ctx.createGain();
  const analyser = ctx.createAnalyser();
  analyser.fftSize = 2048;
  const buffer = new Float32Array(analyser.fftSize);
  const bus = ctx.createDynamicsCompressor(), output = ctx.createMediaStreamDestination();
  bus.threshold.value = -8;
  bus.connect(output);
  voice.connect(bus);
  music.connect(bus);
  wet.connect(bus);
  function levels({ vocal, beat, effect }) {
    for (const [node, level] of [[voice,vocal],[music,beat],[wet,effect*vocal]])
      node.gain.setTargetAtTime(level, ctx.currentTime, .015);
  }
  levels(mix);
  function release() {
    closed = true;
    clearInterval(timer);
    clearTimeout(deadline);
    stream?.getTracks().forEach(t => t.stop());
    backing?.pause();
    if (url) URL.revokeObjectURL(url);
    sample?.port.close();
    output.stream.getTracks().forEach(t => t.stop());
    ctx.close().catch(() => {});
  }
  function stop() {
    if (closed) return;
    if (recorder && recorder.state !== 'inactive') {
      status('Finishing');
      recorder.stop();
    } else status('Ready');
    release();
  }
  function error(message) {
    if (closed) return;
    stop();
    fail(message);
  }
  async function prepare() {
    try {
      const ready = ctx.resume().catch(() => {});
      stream = await navigator.mediaDevices.getUserMedia({ audio: {
        echoCancellation: true, noiseSuppression: true, autoGainControl: false,
      }});
      if (closed) { stream.getTracks().forEach(t => t.stop()); return; }
      stream.getAudioTracks()[0].onended = stop;
      await ready;
      if (closed) return;
      const input = ctx.createMediaStreamSource(stream);
      input.connect(analyser);
      input.connect(voice);
      const delay = ctx.createDelay();
      delay.delayTime.value = .17;
      const reverb = ctx.createConvolver();
      reverb.buffer = impulse(ctx);
      input.connect(delay).connect(reverb).connect(wet);
      // Only the backing reaches speakers. Never feed the mic back to the room.
      if (file) {
        backing = new Audio();
        backing.src = url = URL.createObjectURL(file);
        backing.onended = stop;
        backing.onerror = () => error('Cannot play that backing file. Try MP3 or WAV.');
        ctx.createMediaElementSource(backing).connect(music);
        music.connect(ctx.destination);
      }
      if (ctx.audioWorklet) {
        try {
          await ctx.audioWorklet.addModule(sampleURL);
          if (closed) return;
          sample = new AudioWorkletNode(ctx, 'duet-vocal');
          input.connect(sample).connect(bus);
          sample.port.onmessage = ({data}) => excerpt.push(data);
        } catch { /* A blocked worklet must not prevent recording. */ }
      }
      if (closed) return;
      const mimeType = ['audio/webm;codecs=opus','audio/mp4','audio/ogg;codecs=opus']
        .find(t => MediaRecorder.isTypeSupported(t));
      recorder = new MediaRecorder(output.stream, mimeType ? {mimeType} : {});
      recorder.ondataavailable = e => { if (e.data.size) chunks.push(e.data); };
      recorder.onerror = () => error('Recording interrupted. Check your device.');
      recorder.onstop = () => {
        if (!closed) release();
        if (!chunks.length) { status('Ready'); fail('The recorder returned no sound file. Try a longer take.'); return; }
        finish({ id: crypto.randomUUID(), date: Date.now(),
          blob: new Blob(chunks, { type: chunks[0].type || recorder.mimeType }),
          report: summary(notes), mixed: Boolean(file), excerpt, rate: ctx.sampleRate });
      };
      let start = 0, elapsed = 0;
      status('Check mic');
      deadline = setTimeout(() => error('Mic check timed out. Start a new check.'), 90000);
      timer = setInterval(() => {
        if (recorder.state === 'paused') return;
        analyser.getFloatTimeDomainData(buffer);
        const midi = pitch(buffer, ctx.sampleRate);
        if (recorder.state === 'recording') {
          notes.push(midi);
          elapsed = performance.now() - start;
          if (elapsed >= 600000) { stop(); return; }
        }
        meter(buffer, midi, elapsed);
      }, 100);
      function play() {
        start = performance.now() - elapsed;
        sample?.port.postMessage(true);
        status('Recording');
        backing?.play().catch(() => { if (!backing.paused || recorder.state === 'recording') error('Backing playback blocked. Try a supported file.'); });
      }
      controls.begin = () => {
        clearTimeout(deadline);
        deadline = setTimeout(stop, 15*60*1000);
        let n = 3;
        status('3');
        const countdown = setInterval(() => {
          if (closed || --n === 0) {
            clearInterval(countdown);
            if (closed) return;
            try { recorder.start(1000); play(); }
            catch { error('Could not start the recorder.'); }
          } else status(String(n));
        }, 1000);
      };
      controls.pause = () => {
        if (closed) return;
        if (recorder.state === 'recording') {
          recorder.pause();
          sample?.port.postMessage(false);
          backing?.pause();
          status('Paused');
        } else if (recorder.state === 'paused') {
          recorder.resume();
          play();
        }
      };
    } catch { error('Check microphone permission and browser audio support.'); }
  }
  const controls = { levels, stop };
  prepare();
  return controls;
}

export async function resample({ excerpt, rate }) {
  const length = excerpt.reduce((sum, part) => sum + part.length, 0);
  const offline = new OfflineAudioContext(1, Math.ceil(length * 22050/rate), 22050);
  const source = offline.createBufferSource();
  source.buffer = offline.createBuffer(1, length, rate);
  let offset = 0;
  for (const part of excerpt) {
    source.buffer.copyToChannel(part, 0, offset);
    offset += part.length;
  }
  source.connect(offline.destination);
  source.start();
  return (await offline.startRendering()).getChannelData(0);
}
