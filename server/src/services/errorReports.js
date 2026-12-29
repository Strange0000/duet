import express from 'express';
import rateLimit from 'express-rate-limit';
import sharp from 'sharp';
import { z } from 'zod';

const entry = z.object({
  at: z.string().max(64).optional(),
  kind: z.string().max(40).optional(),
  message: z.string().max(500),
  stack: z.string().max(1000).optional(),
  path: z.string().max(256).optional(),
  version: z.string().max(32).optional(),
});
const report = z.object({
  description: z.string().trim().max(2000).default(''),
  version: z.string().max(32).default(''),
  platform: z.string().max(32).default(''),
  page: z.string().max(200).default(''),
  errors: z.array(entry).max(30).default([]),
  screenshot: z.string().max(1600000).nullish(),
}).refine(data => data.description || data.screenshot || data.errors.some(e => e.message.trim()));

async function sanitizeImage(value) {
  const match = /^data:image\/(jpeg|png|webp);base64,([A-Za-z0-9+/]+={0,2})$/.exec(value);
  if (!match) throw new Error('Invalid image');
  const image = sharp(Buffer.from(match[2], 'base64'), { limitInputPixels: 16000000, failOn: 'warning' });
  const info = await image.metadata();
  if (info.format !== match[1] || (info.pages ?? 1) !== 1) throw new Error('Invalid format');
  const bytes = await image.rotate().resize(1280, 1280, { fit: 'inside', withoutEnlargement: true })
    .jpeg({ quality: 80 }).toBuffer();
  return 'data:image/jpeg;base64,' + bytes.toString('base64');
}

export function createErrorReports(db) {
  const router = express.Router();
  const limit = rateLimit({
    windowMs: 60 * 60 * 1000, max: 10, standardHeaders: true, legacyHeaders: false,
    message: { error: 'Too many reports. Try again later.' },
  });
  router.post('/', limit, express.json({ limit: '2mb' }), async (req, res) => {
    const parsed = report.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Check the description, logs and image size.' });
    const { errors, screenshot, ...fields } = parsed.data;
    let attachment = null;
    if (screenshot != null) {
      try { attachment = await sanitizeImage(screenshot); }
      catch { return res.status(400).json({ error: 'Choose a valid PNG, JPG or WebP screenshot.' }); }
    }
    try {
      const saved = await db.errorReport.create({
        data: { ...fields, errors: JSON.stringify(errors), screenshot: attachment },
      });
      return res.status(201).json({ ok: true, id: saved.id });
    } catch (error) {
      // Log the failure class only — never the report text or screenshot.
      console.error(JSON.stringify({
        event: 'error-reports', outcome: 'save_failed',
        errorName: error?.name ?? 'Error',
        databaseCode: typeof error?.code === 'string' && /^P\d{4}$/.test(error.code) ? error.code : undefined,
      }));
      return res.status(503).json({ error: 'Reports are temporarily unavailable.' });
    }
  });
  return router;
}
