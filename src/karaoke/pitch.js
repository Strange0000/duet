export function note(midi) {
  const n = Math.round(midi);
  return ['C','C♯','D','E♭','E','F','F♯','G','A♭','A','B♭','B'][n % 12] + (Math.floor(n / 12) - 1);
}

// Normalized autocorrelation on a short mic-only window. Reject quiet or noisy frames.
export function pitch(samples, rate) {
  let power = 0;
  for (const x of samples) power += x*x;
  if (power / samples.length < 0.0001) return null;
  let best = 0, score = 0, crossed = false;
  for (let lag = 1; lag <= Math.min(samples.length / 2, rate / 75); lag++) {
    let dot = 0, energy = 0;
    for (let i = 0; i < samples.length - lag; i += 3) {
      const a = samples[i], b = samples[i + lag];
      dot += a*b;
      energy += a*a + b*b;
    }
    const corr = 2*dot / (energy || 1);
    // Ignore the zero-lag lobe, which is wide for low voices.
    if (corr < .35) crossed = true;
    if (!crossed || lag < Math.floor(rate / 1100)) continue;
    if (score > .8 && corr < score) break;
    if (corr > score) { best = lag; score = corr; }
  }
  return score > .8 ? 69 + 12*Math.log2(rate / (440*best)) : null;
}

export function summary(notes) {
  const sorted = notes.filter(Number.isFinite).sort((a,b) => a-b);
  if (sorted.length < 6) return null;
  let pairs = 0, steady = 0;
  for (let i = 1; i < notes.length; i++) {
    if (notes[i] == null || notes[i-1] == null) continue;
    pairs++;
    if (Math.abs(notes[i]-notes[i-1]) < .5) steady++;
  }
  if (!pairs) return null;
  const at = q => Math.round(sorted[Math.floor(q*(sorted.length-1))]);
  return { low: at(.05), high: at(.95), stability: Math.round(100*steady/pairs) };
}

export function timedWords(text, offset = 0) {
  const parts = text.split(/(<\d{1,3}:[0-5]\d(?:\.\d{1,3})?>)/);
  if (parts.length === 1) return null;
  const words = [{ms: -Infinity, text: parts[0]}];
  for (let i=1; i<parts.length; i+=2) {
    const [m,s] = parts[i].slice(1,-1).split(':');
    words.push({ms: Math.round((Number(m)*60+Number(s))*1000)-offset, text:parts[i+1]});
  }
  return words;
}
