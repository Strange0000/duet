import { z } from 'zod';
import rateLimit from 'express-rate-limit';

const midi = z.number().int().min(0).max(127);
const schema = z.object({
  low: midi, high: midi, stability: z.number().int().min(0).max(100),
}).strict().refine(s => s.low <= s.high);

export function registerVocalCoach({ router, signedIn, handle, limit }) {
  const perUser = rateLimit({
    windowMs: 3600000, max: 5, keyGenerator: req => req.viewer.userId,
    standardHeaders: true, legacyHeaders: false,
    message: { error: 'Try the local exercise for now.' },
  });
  router.post('/vocal-coach', limit, signedIn, perUser, handle(async (req,res) => {
    const stats = schema.safeParse(req.body);
    if (!stats.success) return res.status(400).json({error:'Invalid vocal summary.'});
    const tip = await requestTip(stats.data);
    res.json({tip});
  }));
}

export async function requestTip(summary, env = process.env, send = fetch) {
  const {GEMINI_API_KEY:key, DUET_COACH_MODEL:model} = env;
  if (!key || !/^gemini-[a-z0-9.-]+$/.test(model || '')) throw new Error('Coach disabled');
  const {low,high,stability} = schema.parse(summary);
  const prompt = 'Give one gentle singing exercise in under 40 words. No medical advice, grading or links. '
    + 'Observed MIDI range ' + low + ' to ' + high + '. Adjacent samples within half a semitone: '
    + stability + ' percent. Changes may be intentional. Do not assume a target melody.';
  const response = await send('https://generativelanguage.googleapis.com/v1beta/models/' + model + ':generateContent',{
    method:'POST', signal:AbortSignal.timeout(8500),
    headers:{'Content-Type':'application/json','x-goog-api-key':key},
    body:JSON.stringify({contents:[{parts:[{text:prompt}]}],generationConfig:{maxOutputTokens:400}}),
  });
  if (!response.ok) throw new Error('Coach unavailable');
  const part = (await response.json()).candidates?.[0]?.content?.parts?.find(p => !p.thought && p.text?.trim());
  if (!part) throw new Error('No suggestion');
  return part.text.trim().slice(0,400);
}
